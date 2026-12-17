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
import { loginOpcional } from "../middlewares/autenticacao.js";
import { limitar } from "../middlewares/limite.js";
import { gerarCodigo, normalizarCodigo } from "../util/codigo.js";
import {
  lerInteiro, MIN_PERGUNTAS, MIN_SEGUNDOS, MAX_SEGUNDOS, validarTitulo, validarPerguntas
} from "../util/validacao.js";
import { conferirSenha, gerarHash } from "../servicos/senha.js";
import * as salas from "../tempo-real/salas.js";
import { anunciarMudancaNaSala, resumoDaSala, sincronizarApresentador } from "../tempo-real/servidor-ws.js";

const router = Router();

/**
 * GET /api/salas
 *
 * O lobby: as salas abertas agora, para achar uma sem precisar do
 * código. Pública, sem login — quem procura sala para jogar
 * normalmente ainda nem entrou.
 *
 * O que NÃO sai daqui:
 *   - o código de sala privada (ele entra direto, sem senha);
 *   - o título de quiz fora do catálogo (a moderação não viu);
 *   - o nome de quem apresenta, se a pessoa escolheu ser anônima;
 *   - sala sem ninguém apresentando agora (quem apresentava saiu: ela
 *     passa para outra pessoa ou fecha) ou que já terminou.
 */
router.get(
  "/",
  loginOpcional,
  limitar({ nome: "lobby", max: 120, janela: 60 }),
  async (req, res, next) => {
    try {
      const abertas = (await salas.listarLobby()).filter(
        (s) => s.fase !== "encerrada" && !s.apresentadorAusenteDesde
      );

      const quizIds = [...new Set(abertas.filter((s) => s.noCatalogo).map((s) => s.quizId))];
      const pessoas = [...new Set(abertas.map((s) => s.apresentadorId))];

      const [{ rows: quizzes }, { rows: usuarios }] = await Promise.all([
        // A capa vai pelo mesmo endereço do catálogo, com a versão para
        // o navegador não mostrar uma capa velha do cache.
        pool.query(
          `SELECT q.id, q.categoria, q.tema, q.etiquetas,
                  (CASE WHEN c.quiz_id IS NOT NULL
                        THEN '/api/quizzes/' || q.id || '/capa?v=' || q.versao END) AS imagem_url
             FROM quizzes q
             LEFT JOIN capas c ON c.quiz_id = q.id
            WHERE q.id = ANY($1) AND q.situacao = 'publicado'`,
          [quizIds]
        ),
        pool.query("SELECT id, nome, anonimo FROM usuarios WHERE id = ANY($1)", [pessoas])
      ]);
      const quizPorId = new Map(quizzes.map((q) => [q.id, q]));
      const pessoaPorId = new Map(usuarios.map((u) => [u.id, u]));

      res.json({
        salas: abertas.map((s) => {
          // Saiu do catálogo depois de a sala abrir (tirado do ar por
          // denúncia): a partir daí, o lobby o trata como os outros.
          const quiz = s.noCatalogo ? quizPorId.get(s.quizId) : null;
          const pessoa = pessoaPorId.get(s.apresentadorId);
          return {
            id: s.idLobby,
            codigo: s.publica ? s.codigo : null,
            publica: s.publica,
            temSenha: Boolean(s.senhaHash),
            titulo: quiz ? s.titulo : null,
            quizId: quiz ? s.quizId : null,
            categoria: quiz?.categoria ?? null,
            // Para bater o olho e saber o tema: a capa (ou, sem ela, a
            // tela desenha a da categoria) e o que entra na busca.
            imagemUrl: quiz?.imagem_url ?? null,
            tema: quiz?.tema ?? null,
            etiquetas: quiz?.etiquetas ?? [],
            apresentador: pessoa && !pessoa.anonimo ? pessoa.nome : null,
            jogadores: s.jogadores,
            limite: s.limite,
            fase: s.fase,
            pergunta: s.fase === "aguardando" || s.indice === null ? null : s.indice + 1,
            totalPerguntas: s.totalPerguntas,
            // Quem apresenta não entra como jogador na própria sala.
            sua: Boolean(req.usuarioId) && req.usuarioId === s.apresentadorId
          };
        })
      });
    } catch (erro) {
      next(erro);
    }
  }
);

/**
 * POST /api/salas/lobby/:id/entrar
 * body: { senha? }
 *
 * Troca uma sala do lobby pelo código dela, que é o que a tela do
 * jogador usa para entrar. Pública devolve direto; privada só com a
 * senha certa; privada sem senha, nunca (só entra quem tem o código).
 *
 * O limite por IP é o que impede adivinhar a senha no braço.
 */
router.post(
  "/lobby/:id/entrar",
  limitar({ nome: "senha-sala", max: 10, janela: 10 * 60 }),
  async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const codigo = /^[0-9a-f-]{36}$/.test(id) ? await salas.codigoDoLobby(id) : null;
      const sala = codigo ? await salas.ler(codigo) : null;

      if (!sala || sala.fase === "encerrada") {
        return res.status(404).json({ erro: "Essa sala não está mais aberta" });
      }
      if (sala.publica) return res.json({ codigo });

      const senha = typeof req.body?.senha === "string" ? req.body.senha.trim() : "";
      if (!senha || !(await conferirSenha(senha, sala.senhaHash ?? ""))) {
        return res.status(403).json({ erro: "Senha incorreta" });
      }

      res.json({ codigo });
    } catch (erro) {
      next(erro);
    }
  }
);

/**
 * POST /api/salas/:codigo/senha
 * body: { senha }
 *
 * Confere a senha de uma sala privada antes de a tela levar a pessoa
 * para a partida. Quem decide de verdade é a entrada pelo WebSocket,
 * que confere de novo; isto é para o erro aparecer na própria janela.
 * Mesmo limite por IP da entrada pelo lobby.
 */
router.post(
  "/:codigo/senha",
  limitar({ nome: "senha-sala", max: 10, janela: 10 * 60 }),
  async (req, res, next) => {
    try {
      const codigo = normalizarCodigo(req.params.codigo);
      const sala = codigo ? await salas.ler(codigo) : null;
      if (!sala) return res.status(404).json({ erro: "Sala não encontrada" });
      if (sala.publica) return res.json({ ok: true });

      const senha = typeof req.body?.senha === "string" ? req.body.senha.trim() : "";
      if (!senha || !(await conferirSenha(senha, sala.senhaHash ?? ""))) {
        return res.status(403).json({ erro: "Senha incorreta" });
      }
      res.json({ ok: true });
    } catch (erro) {
      next(erro);
    }
  }
);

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
          // Privada: a tela pede a senha antes de entrar.
          privada: !sala.publica,
          voce_apresenta: Boolean(req.usuarioId) && req.usuarioId === sala.apresentadorId,
          // Para a tela dizer a quem apresenta onde ele joga (no telão).
          apresentador_joga: sala.apresentadorJoga
        }
      });
    } catch (erro) {
      next(erro);
    }
  }
);

/**
 * POST /api/salas
 * body: { quiz_id, apelido? }   ou   { quiz: { titulo, perguntas }, apelido?, senha }
 *
 * Abre uma sala para um quiz do catálogo.
 *
 * Não pede conta: quem só quer juntar os amigos não precisa se
 * cadastrar. Quem abre recebe a CHAVE da sala, que a tela de
 * apresentar usa para se identificar (com conta, a conta também
 * serve). Sem conta, a pessoa diz o apelido com que aparece na sala,
 * e só apresenta quizzes do catálogo — rascunho é de uma conta.
 *
 * Também não pede ser dono do quiz. Com o catálogo público, exigir
 * posse aqui deixaria a maior parte da vitrine com um botão que só
 * dá erro.
 *
 * QUIZ NA HORA: no lugar de quiz_id, o quiz inteiro (`quiz`), montado
 * no editor por quem não tem conta. Ele não vai para o banco: fica
 * com a sala, no Redis, e some com ela — e a partida não grava
 * resultado. Como ninguém da moderação o viu, a sala é privada, com
 * senha (a regra dos rascunhos). Salvar o quiz é só com conta.
 *
 * Apresentar não muda o quiz: lê as perguntas e conta uma
 * abertura. O que muda conteúdo continua trancado no dono.
 */
router.post(
  "/",
  loginOpcional,
  // Sem conta, o limite é por endereço.
  limitar({ nome: "criar-sala", max: 30, janela: 60 * 60, chave: (req) => req.usuarioId ?? req.ip }),
  async (req, res, next) => {
    try {
      const temporario = req.body?.quiz_id === undefined && req.body?.quiz !== undefined;
      let quizId = null;
      let quiz;
      let quizTemporario = null;

      if (temporario) {
        const lido = lerQuizTemporario(req.body.quiz);
        if (lido.erro) return res.status(400).json({ erro: lido.erro });
        quizTemporario = lido.perguntas;
        quiz = { titulo: lido.titulo, publicado: false, perguntas: lido.perguntas.length };
      } else {
        quizId = lerInteiro(req.body?.quiz_id, {
          padrao: null,
          minimo: 1,
          maximo: 2147483647
        });

        if (quizId === null) return res.status(400).json({ erro: "Informe o quiz" });

        const lido = await lerQuizApresentavel(quizId, req.usuarioId ?? null);
        if (lido.erro) return res.status(lido.status).json({ erro: lido.erro });
        quiz = lido.quiz;
      }

      // A partida do jeito que o apresentador montou: quantas
      // perguntas e quantos segundos cada. Os dois são opcionais —
      // sem eles, entram todas, cada uma com o seu tempo.
      const { quantidade, segundos, erro: erroConfig } = lerConfiguracao(req.body, quiz.perguntas);
      if (erroConfig) return res.status(400).json({ erro: erroConfig });

      const { publica, senha, erro: erroAcesso } = lerAcesso(req.body, quiz.publicado);
      if (erroAcesso) return res.status(400).json({ erro: erroAcesso });

      const { limite, erro: erroLimite } = lerLimite(req.body);
      if (erroLimite) return res.status(400).json({ erro: erroLimite });

      // Quem abre a sala também joga, a não ser que escolha só apresentar.
      const { apresentadorJoga, erro: erroJoga } = lerApresentadorJoga(req.body, true);
      if (erroJoga) return res.status(400).json({ erro: erroJoga });

      // Sem conta, o nome com que quem apresenta aparece na sala.
      let apelido = null;
      if (!req.usuarioId) {
        apelido = typeof req.body?.apelido === "string" ? req.body.apelido.trim() : "";
        if (apelido.length < 2 || apelido.length > 20) {
          return res.status(400).json({ erro: "Escolha um apelido de 2 a 20 letras para aparecer na sala." });
        }
      }

      // Conta o acesso só com o pedido conferido: um pedido recusado
      // (tempo fora da faixa, sala privada sem senha) não abriu sala.
      if (quiz.publicado) await contarAbertura(quizId);

      const { chave, hash } = salas.novaChave();

      const codigo = await sortearCodigoLivre({
        quizId,
        quantidade,
        segundos,
        apresentadorId: req.usuarioId ?? null,
        chaveHash: hash,
        apresentadorApelido: apelido,
        titulo: quiz.titulo,
        publica,
        senhaHash: senha ? await gerarHash(senha) : null,
        noCatalogo: quiz.publicado,
        limite,
        disponiveis: quiz.perguntas,
        apresentadorJoga,
        quizTemporario
      });

      res.status(201).json({
        // Só quem abriu recebe: é ela que reconhece a tela de apresentar.
        chave,
        sala: {
          codigo,
          titulo: quiz.titulo,
          quizId,
          temporario,
          noCatalogo: quiz.publicado,
          publica,
          temSenha: Boolean(senha),
          limite,
          quantidade,
          disponiveis: quiz.perguntas,
          // Quantas vão de fato para a partida, não quantas o quiz tem.
          perguntas: quantidade ?? quiz.perguntas,
          segundos,
          apresentadorJoga,
          fase: "aguardando"
        }
      });
    } catch (erro) {
      next(erro);
    }
  }
);

/**
 * PATCH /api/salas/:codigo
 * body: { quiz_id?, quantidade?, segundos?, apresentador_joga?, publica?, senha?, limite? }
 *
 * Quem apresenta muda a sala sem fechar e abrir outra — e sem a turma
 * inteira ter de digitar um código novo: o quiz e a partida montada
 * (quantidade, segundos), se ele também joga, quem pode entrar
 * (publica, senha) e quantos cabem (limite).
 *
 * Só entre uma partida e outra. Com a partida andando, quem apresenta
 * não mexe em nada — no máximo bane alguém, pelo WebSocket.
 *
 * Trocar o quiz sem dizer quantidade e segundos volta ao padrão
 * (todas, cada uma com o seu tempo): os números do quiz anterior não
 * servem para o novo. O limite e o acesso valem para quem CHEGA:
 * ninguém que já está na sala é tirado por isso.
 *
 * As mesmas regras de abrir a sala: quiz fora do catálogo só em sala
 * privada, sala privada sempre com senha. Privada que continua
 * privada mantém a senha se não vier outra.
 *
 * Quem apresenta se identifica pela conta ou pela chave da sala, no
 * cabeçalho X-Chave-Sala (no corpo ela ficaria nos logs de quem
 * registra pedidos; na URL, no histórico).
 */
router.patch(
  "/:codigo",
  loginOpcional,
  limitar({ nome: "mudar-sala", max: 120, janela: 60 * 60, chave: (req) => req.usuarioId ?? req.ip }),
  async (req, res, next) => {
    try {
      const codigo = normalizarCodigo(req.params.codigo);
      if (!codigo) return res.status(400).json({ erro: "Código inválido" });

      const sala = await salas.ler(codigo);
      if (!sala) return res.status(404).json({ erro: "Sala não encontrada" });
      const pelaConta = Boolean(req.usuarioId) && sala.apresentadorId === req.usuarioId;
      const pelaChave = salas.conferirChave(req.get("x-chave-sala"), sala.chaveApresentador);
      if (!pelaConta && !pelaChave) {
        return res.status(req.usuarioId || req.get("x-chave-sala") ? 403 : 401).json({ erro: "Esta sala não é sua" });
      }

      if (sala.fase !== "aguardando") {
        return res.status(409).json({
          erro: "Com a partida andando, a sala não muda: dá só para banir. O resto muda entre uma partida e outra."
        });
      }

      const corpo = req.body ?? {};
      const veio = (campo) => Object.hasOwn(corpo, campo);
      const campos = {};

      // ----- O quiz e a partida -----
      let noCatalogo = sala.noCatalogo;

      if (veio("quiz_id") || veio("quantidade") || veio("segundos")) {
        // O quiz temporário fica como está (só muda quantas e quantos
        // segundos), a não ser que venha outro quiz no lugar dele.
        const fica = !veio("quiz_id") && sala.temporario;
        const quizId = veio("quiz_id")
          ? lerInteiro(corpo.quiz_id, { padrao: null, minimo: 1, maximo: 2147483647 })
          : sala.quizId;
        if (quizId === null && !fica) return res.status(400).json({ erro: "Informe o quiz" });

        let quiz = { titulo: sala.titulo, publicado: false, perguntas: sala.disponiveis };
        if (!fica) {
          const lido = await lerQuizApresentavel(quizId, req.usuarioId ?? null);
          if (lido.erro) return res.status(lido.status).json({ erro: lido.erro });
          quiz = lido.quiz;
        }

        const trocou = quizId !== sala.quizId;
        const { quantidade, segundos, erro: erroConfig } = lerConfiguracao(
          {
            quantidade: veio("quantidade") ? corpo.quantidade : trocou ? null : sala.quantidade,
            segundos: veio("segundos") ? corpo.segundos : trocou ? null : sala.segundos
          },
          quiz.perguntas
        );
        if (erroConfig) return res.status(400).json({ erro: erroConfig });

        Object.assign(campos, { quantidade, segundos });
        if (!fica) {
          Object.assign(campos, {
            quizId,
            titulo: quiz.titulo,
            noCatalogo: quiz.publicado,
            disponiveis: quiz.perguntas,
            // Trocou o quiz temporário por um de verdade: ele sai de cena.
            temporario: false
          });
        }
        noCatalogo = quiz.publicado;
      }

      // ----- Quem apresenta também joga? -----
      if (veio("apresentador_joga")) {
        const { apresentadorJoga, erro: erroJoga } = lerApresentadorJoga(corpo, sala.apresentadorJoga);
        if (erroJoga) return res.status(400).json({ erro: erroJoga });
        campos.apresentadorJoga = apresentadorJoga;
      }

      // ----- Quem pode entrar -----
      let publica = sala.publica;

      if (veio("publica") || veio("senha")) {
        const querPublica = veio("publica") ? corpo.publica === true : sala.publica;
        const senhaNova = typeof corpo.senha === "string" ? corpo.senha.trim() : "";

        if (!querPublica && sala.senhaHash && !senhaNova) {
          // Continua privada, com a senha de antes.
          publica = false;
        } else {
          const lido = lerAcesso({ publica: querPublica, senha: corpo.senha }, noCatalogo);
          if (lido.erro) return res.status(400).json({ erro: lido.erro });
          publica = lido.publica;
          campos.publica = lido.publica;
          campos.senhaHash = lido.senha ? await gerarHash(lido.senha) : null;
        }
      }

      // Trocar para um quiz fora do catálogo numa sala pública: pelo
      // lobby passaria um título que a moderação não viu.
      if (publica && !noCatalogo) {
        return res.status(400).json({
          erro: "Este quiz não está no catálogo, então a sala precisa ser privada, com senha."
        });
      }

      // ----- Quantos cabem -----
      if (veio("limite")) {
        const { limite, erro: erroLimite } = lerLimite(corpo);
        if (erroLimite) return res.status(400).json({ erro: erroLimite });
        campos.limite = limite;
      }

      // Cada quiz conta um acesso por sala: trocar de um para outro e
      // voltar não infla o "mais acessados".
      if (campos.quizId && noCatalogo && (await salas.anotarQuizApresentado(codigo, campos.quizId))) {
        await contarAbertura(campos.quizId);
      }

      await salas.atualizar(codigo, campos);
      if ("apresentadorJoga" in campos && campos.apresentadorJoga !== sala.apresentadorJoga) {
        await sincronizarApresentador(codigo);
      }
      await anunciarMudancaNaSala(codigo);

      // O mesmo resumo que a sala recebeu em "sala-atualizada".
      res.json({ sala: resumoDaSala(await salas.ler(codigo)) });
    } catch (erro) {
      next(erro);
    }
  }
);

/**
 * O quiz montado na hora (sem conta), conferido com as mesmas regras
 * de salvar um quiz, já no formato da partida: { titulo, perguntas }
 * ou { erro }. Só as ativas; os ids são da sala (não há banco).
 */
function lerQuizTemporario(bruto) {
  if (!bruto || typeof bruto !== "object") return { erro: "Formato inválido do quiz" };

  const erro = validarTitulo(bruto.titulo) ?? validarPerguntas(bruto.perguntas);
  if (erro) return { erro };

  let proximoId = 1;
  const perguntas = bruto.perguntas
    .filter((p) => p.ativa !== false)
    .map((p) => ({
      id: proximoId++,
      enunciado: p.enunciado.trim(),
      segundos: p.segundos,
      alternativas: p.alternativas.map((a) => ({ id: proximoId++, texto: a.texto.trim(), correta: a.correta === true }))
    }));

  return { titulo: bruto.titulo.trim(), perguntas };
}

/**
 * O quiz pode ir para uma sala desta pessoa? Devolve { quiz } com
 * { titulo, publicado, perguntas } ou { status, erro }.
 *
 * Publicado, qualquer um apresenta. Rascunho, só o dono — numa sala
 * privada, para quem tiver o código. É o jeito de testar com os
 * amigos antes de pedir aprovação; e quem entra pelo código escolheu
 * entrar. A partida só não vale ranking (ver gravarResultados).
 */
async function lerQuizApresentavel(quizId, usuarioId) {
  const { rows } = await pool.query(
    `SELECT q.id, q.titulo, q.situacao, q.usuario_id,
            (SELECT COUNT(*) FROM perguntas p
              WHERE p.quiz_id = q.id AND p.ativa)::int AS perguntas
       FROM quizzes q
      WHERE q.id = $1`,
    [quizId]
  );

  const publicado = rows[0]?.situacao === "publicado";

  if (rows.length === 0 || (!publicado && rows[0].usuario_id !== usuarioId)) {
    return { status: 404, erro: "Quiz não encontrado" };
  }

  // Salvar já exige o mínimo, mas quiz antigo (de antes da
  // regra) pode estar abaixo dele. Barrar aqui é mais gentil
  // do que deixar 20 pessoas entrarem numa partida curta — e
  // mantém o ranking justo, que soma pontos por pergunta.
  if (rows[0].perguntas < MIN_PERGUNTAS) {
    return {
      status: 400,
      erro: `Este quiz tem ${rows[0].perguntas} pergunta(s) ativa(s); são precisas pelo menos ${MIN_PERGUNTAS}`
    };
  }

  return { quiz: { titulo: rows[0].titulo, publicado, perguntas: rows[0].perguntas } };
}

/**
 * Abrir uma sala é o evento que mede popularidade aqui.
 * Não conta quantos jogaram — isso exige histórico, que é
 * a fase 5 —, conta quantas vezes alguém decidiu
 * apresentar este quiz. É o dado honesto disponível hoje.
 *
 * UPDATE direto, sem ler antes: incrementar lendo e
 * escrevendo perderia contagem quando duas salas do mesmo
 * quiz fossem abertas ao mesmo tempo.
 * Duas escritas, cada uma com o seu papel: a linha em
 * `aberturas` guarda QUANDO (e é o que permite cortar por
 * semana ou por dia); o contador em `quizzes` guarda o
 * total, que aparece em toda listagem e seria caro de
 * somar a cada carregamento.
 *
 * Só quiz publicado conta acesso (quem chama confere). Senão,
 * abrir cem salas vazias do próprio rascunho seria o jeito de ele
 * estrear no catálogo já em "mais acessados".
 */
async function contarAbertura(quizId) {
  await pool.query(
    `WITH registro AS (
       INSERT INTO aberturas (quiz_id) VALUES ($1)
     )
     UPDATE quizzes SET partidas = partidas + 1 WHERE id = $1`,
    [quizId]
  );
}

/** Quem apresenta também joga? { apresentadorJoga } ou { erro }; sem o campo, `padrao`. */
function lerApresentadorJoga(corpo, padrao) {
  const valor = corpo?.apresentador_joga;
  if (valor === undefined || valor === null) return { apresentadorJoga: padrao };
  if (typeof valor !== "boolean") return { erro: "apresentador_joga é verdadeiro ou falso." };
  return { apresentadorJoga: valor };
}

/** Quantas pessoas cabem: { limite } ou { erro }. Em branco, o máximo do site. */
function lerLimite(corpo) {
  const vazio = [undefined, null, ""].includes(corpo?.limite);
  const limite = vazio ? salas.MAX_JOGADORES : Number(corpo.limite);

  if (!Number.isInteger(limite) || limite < salas.MIN_LIMITE || limite > salas.MAX_JOGADORES) {
    return { erro: `O limite de jogadores vai de ${salas.MIN_LIMITE} a ${salas.MAX_JOGADORES}.` };
  }
  return { limite };
}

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

/**
 * Quem pode entrar: { publica, senha }.
 *
 * Pública: qualquer um entra, pelo lobby ou pelo código.
 * Privada: SEMPRE com senha, por qualquer caminho — o código serve
 * para achar a sala depressa, não para pular a senha.
 *
 * Sem `publica` no corpo: pública, se o quiz está no catálogo.
 *
 * Quiz fora do catálogo (rascunho, recusado) só abre sala privada:
 * o lobby é uma vitrine, e por ela passaria um título que a
 * moderação nunca viu.
 */
function lerAcesso(corpo, publicado) {
  const publica = corpo?.publica === undefined ? publicado : corpo.publica === true;
  const bruta = corpo?.senha;
  const senha = typeof bruta === "string" ? bruta.trim() : "";

  if (bruta !== undefined && bruta !== null && typeof bruta !== "string") {
    return { erro: "Senha inválida" };
  }
  if (publica && !publicado) {
    return { erro: "Quiz fora do catálogo só abre sala privada. Envie para aprovação para abrir uma sala pública." };
  }
  if (publica && senha) {
    return { erro: "Sala pública não tem senha. Para pedir senha, abra uma sala privada." };
  }
  if (!publica && !senha) {
    return {
      erro: publicado
        ? "Sala privada precisa de senha: é ela que deixa entrar, pelo lobby ou pelo código."
        : "Quiz fora do catálogo abre sala privada, e sala privada precisa de senha."
    };
  }
  if (senha && (senha.length < SENHA_SALA_MIN || senha.length > SENHA_SALA_MAX)) {
    return { erro: `A senha da sala precisa ter de ${SENHA_SALA_MIN} a ${SENHA_SALA_MAX} caracteres.` };
  }

  return { publica, senha: senha || null };
}

const SENHA_SALA_MIN = 4;
const SENHA_SALA_MAX = 40;

/**
 * Sorteia um código e tenta criar; se já existir, sorteia outro.
 *
 * É o mesmo padrão do código curto do atalho, e pelo mesmo
 * motivo: não existe "checar antes se está livre", porque entre a
 * checagem e a criação cabe outra requisição. Quem decide é a
 * operação atômica do Redis (HSETNX), e nós tratamos a derrota.
 */
async function sortearCodigoLivre(dados, tentativas = 5) {
  for (let i = 0; i < tentativas; i++) {
    const codigo = gerarCodigo();
    if (await salas.criar(codigo, dados)) return codigo;
  }

  throw new Error(`Não foi possível gerar um código de sala livre em ${tentativas} tentativas`);
}

export default router;
