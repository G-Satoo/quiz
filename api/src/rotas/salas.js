// ============================================================
// Rotas de sala
// Prefixo: /api/salas
//
// Criar a sala é HTTP comum: acontece uma vez, o apresentador
// espera a resposta, e o resultado é um código. Só depois disso
// ele abre o WebSocket para conduzir a partida.
//
// A regra que separa as duas coisas: **HTTP para o que acontece
// uma vez e tem resposta; WebSocket para o que acontece o tempo
// todo e não foi pedido.**
// ============================================================

import { Router } from "express";

import { pool } from "../../db/pool.js";
import { exigirLogin, loginOpcional } from "../middlewares/autenticacao.js";
import { limitar } from "../middlewares/limite.js";
import { gerarCodigo, normalizarCodigo } from "../util/codigo.js";
import { lerInteiro, MIN_PERGUNTAS, MIN_SEGUNDOS, MAX_SEGUNDOS } from "../util/validacao.js";
import * as salas from "../tempo-real/salas.js";

const router = Router();

/**
 * GET /api/salas/:codigo
 *
 * Pública: é o que a tela de entrada do jogador chama para dizer
 * "sala encontrada, digite seu apelido" antes de abrir o
 * WebSocket. Devolve o mínimo — o título, para a pessoa confirmar
 * que entrou no lugar certo.
 *
 * `voce_apresenta` avisa a tela de entrada, antes de abrir o
 * WebSocket, que quem pergunta é o próprio apresentador — que não
 * pode entrar como jogador (o WebSocket recusa do mesmo jeito).
 */
router.get(
  "/:codigo",
  loginOpcional,
  // Sem limite, isto vira um jeito confortável de varrer códigos
  // até achar salas abertas.
  limitar({ nome: "consulta-sala", max: 30, janela: 60 }),
  async (req, res, next) => {
    try {
      const codigo = normalizarCodigo(req.params.codigo);
      if (!codigo) return res.status(400).json({ erro: "Código inválido" });

      const sala = await salas.ler(codigo);
      if (!sala) return res.status(404).json({ erro: "Sala não encontrada" });

      res.json({
        sala: {
          codigo: sala.codigo,
          titulo: sala.titulo,
          fase: sala.fase,
          jogadores: (await salas.listarJogadores(codigo)).length,
          voce_apresenta: Boolean(req.usuarioId) && req.usuarioId === sala.apresentadorId
        }
      });
    } catch (erro) {
      next(erro);
    }
  }
);

/**
 * POST /api/salas
 * body: { quiz_id }
 *
 * Abre uma sala para um quiz do catálogo.
 *
 * Pede login — a sala tem um apresentador, que precisa ser
 * alguém — mas não pede ser dono do quiz. Com o catálogo
 * público, exigir posse aqui deixaria a maior parte da vitrine
 * com um botão que só dá erro.
 *
 * Apresentar não muda o quiz: lê as perguntas e conta uma
 * abertura. O que muda conteúdo continua trancado no dono.
 */
router.post(
  "/",
  exigirLogin,
  limitar({ nome: "criar-sala", max: 30, janela: 60 * 60, chave: (req) => req.usuarioId }),
  async (req, res, next) => {
    try {
      const quizId = lerInteiro(req.body?.quiz_id, {
        padrao: null,
        minimo: 1,
        maximo: 2147483647
      });

      if (quizId === null) return res.status(400).json({ erro: "Informe o quiz" });

      const { rows } = await pool.query(
        `SELECT q.id, q.titulo, q.situacao, q.usuario_id,
                (SELECT COUNT(*) FROM perguntas p
                  WHERE p.quiz_id = q.id AND p.ativa)::int AS perguntas
           FROM quizzes q
          WHERE q.id = $1`,
        [quizId]
      );

      // Publicado, qualquer um apresenta. Rascunho, só o dono —
      // numa sala privada, para quem tiver o código. É o jeito de
      // testar com os amigos antes de pedir aprovação; e quem entra
      // pelo código escolheu entrar. A partida só não vale ranking
      // (ver gravarResultados).
      const publicado = rows[0]?.situacao === "publicado";

      if (rows.length === 0 || (!publicado && rows[0].usuario_id !== req.usuarioId)) {
        return res.status(404).json({ erro: "Quiz não encontrado" });
      }

      // Salvar já exige o mínimo, mas quiz antigo (de antes da
      // regra) pode estar abaixo dele. Barrar aqui é mais gentil
      // do que deixar 20 pessoas entrarem numa partida curta — e
      // mantém o ranking justo, que soma pontos por pergunta.
      if (rows[0].perguntas < MIN_PERGUNTAS) {
        return res.status(400).json({
          erro: `Este quiz tem ${rows[0].perguntas} pergunta(s) ativa(s); são precisas pelo menos ${MIN_PERGUNTAS}`
        });
      }

      // Abrir uma sala é o evento que mede popularidade aqui.
      // Não conta quantos jogaram — isso exige histórico, que é
      // a fase 5 —, conta quantas vezes alguém decidiu
      // apresentar este quiz. É o dado honesto disponível hoje.
      //
      // UPDATE direto, sem ler antes: incrementar lendo e
      // escrevendo perderia contagem quando duas salas do mesmo
      // quiz fossem abertas ao mesmo tempo.
      // Duas escritas, cada uma com o seu papel: a linha em
      // `aberturas` guarda QUANDO (e é o que permite cortar por
      // semana ou por dia); o contador em `quizzes` guarda o
      // total, que aparece em toda listagem e seria caro de
      // somar a cada carregamento.
      // Só quiz publicado conta acesso. Senão, abrir cem salas
      // vazias do próprio rascunho seria o jeito de ele estrear no
      // catálogo já em "mais acessados".
      if (publicado) {
        await pool.query(
          `WITH registro AS (
             INSERT INTO aberturas (quiz_id) VALUES ($1)
           )
           UPDATE quizzes SET partidas = partidas + 1 WHERE id = $1`,
          [quizId]
        );
      }

      // A partida do jeito que o apresentador montou: quantas
      // perguntas e quantos segundos cada. Os dois são opcionais —
      // sem eles, entram todas, cada uma com o seu tempo.
      const { quantidade, segundos, erro: erroConfig } = lerConfiguracao(req.body, rows[0].perguntas);
      if (erroConfig) return res.status(400).json({ erro: erroConfig });

      const codigo = await sortearCodigoLivre({
        quizId,
        quantidade,
        segundos,
        apresentadorId: req.usuarioId,
        titulo: rows[0].titulo
      });

      res.status(201).json({
        sala: {
          codigo,
          titulo: rows[0].titulo,
          // Quantas vão de fato para a partida, não quantas o quiz tem.
          perguntas: quantidade ?? rows[0].perguntas,
          segundos,
          fase: "aguardando"
        }
      });
    } catch (erro) {
      next(erro);
    }
  }
);

/**
 * Sorteia um código e tenta criar; se já existir, sorteia outro.
 *
 * É o mesmo padrão do código curto do atalho, e pelo mesmo
 * motivo: não existe "checar antes se está livre", porque entre a
 * checagem e a criação cabe outra requisição. Quem decide é a
 * operação atômica do Redis (HSETNX), e nós tratamos a derrota.
 */
/**
 * Lê e confere quantas perguntas e quantos segundos o apresentador
 * escolheu. `disponiveis` é quantas ativas o quiz tem.
 *
 * Número que não é inteiro é recusado, e não "corrigido": se a tela
 * mandou 7,5 perguntas, algo está errado nela, e consertar calado
 * esconderia o defeito.
 */
function lerConfiguracao(corpo, disponiveis) {
  const bruto = { quantidade: corpo?.quantidade, segundos: corpo?.segundos };
  const vazio = (valor) => valor === undefined || valor === null || valor === "";

  let quantidade = null;
  let segundos = null;

  if (!vazio(bruto.quantidade)) {
    quantidade = Number(bruto.quantidade);
    if (!Number.isInteger(quantidade) || quantidade < MIN_PERGUNTAS || quantidade > disponiveis) {
      return {
        erro: `Escolha entre ${MIN_PERGUNTAS} e ${disponiveis} perguntas — é o que este quiz tem.`
      };
    }
  }

  if (!vazio(bruto.segundos)) {
    segundos = Number(bruto.segundos);
    if (!Number.isInteger(segundos) || segundos < MIN_SEGUNDOS || segundos > MAX_SEGUNDOS) {
      return { erro: `O tempo por pergunta vai de ${MIN_SEGUNDOS} a ${MAX_SEGUNDOS} segundos.` };
    }
  }

  return { quantidade, segundos };
}

async function sortearCodigoLivre(dados, tentativas = 5) {
  for (let i = 0; i < tentativas; i++) {
    const codigo = gerarCodigo();
    if (await salas.criar(codigo, dados)) return codigo;
  }

  throw new Error(`Não foi possível gerar um código de sala livre em ${tentativas} tentativas`);
}

export default router;
