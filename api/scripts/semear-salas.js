// ============================================================
// Deixa salas abertas, para ver a tela "Salas abertas" com gente
//
// Rode com:  npm run semear:salas
//
// Precisa do catálogo de demonstração (npm run semear:catalogo):
// as salas são de quizzes de lá, apresentadas pelas contas dos
// jogadores de demonstração. Uma de cada tipo:
//
//   - pública, na espera, com gente (3 de 10 lugares);
//   - pública, vazia;
//   - pública e CHEIA (4 de 4), para ver o "Cheia" do lobby;
//   - privada (com senha — toda privada tem; a senha sai no fim, no
//     terminal), na espera, com gente;
//   - outra privada, com a mesma senha;
//   - pública, já jogando — PARADA: ninguém está apresentando, então
//     ela não anda. Serve para ver "jogando · pergunta 4 de 10";
//   - privada, de um rascunho da conta demo (aparece sem o título).
//
// As salas vão direto para o Redis, como o servidor faria ao abrir
// uma — sem passar pela rota, que contaria uma abertura do quiz no
// ranking de "mais acessados". Os jogadores são só nomes na lista:
// ninguém está conectado de verdade.
//
// Pode rodar de novo: fecha as salas da rodada anterior antes de
// abrir as novas. Somem sozinhas em 6 horas (a validade de toda sala).
// ============================================================

import "dotenv/config";

import { randomUUID } from "node:crypto";

import { pool } from "../db/pool.js";
import { redis } from "../src/redis.js";
import * as salas from "../src/tempo-real/salas.js";
import * as partida from "../src/tempo-real/partida.js";
import { gerarHash } from "../src/servicos/senha.js";
import { gerarCodigo } from "../src/util/codigo.js";

// Senha de teste da sala privada. Não é de conta nenhuma.
const SENHA_TESTE = "teste123";

// As salas que este script abriu, para fechar na próxima rodada.
const CHAVE_SEMEADAS = "salas:semeadas";

const SALAS = [
  { titulo: "Capitais do mundo", quem: "jogador11@quiz.dev", publica: true, limite: 10, jogadores: ["Ana", "Bruno", "Carla"] },
  { titulo: "Pokémon", quem: "jogador5@quiz.dev", publica: true, jogadores: [] },
  { titulo: "Minecraft", quem: "jogador3@quiz.dev", publica: true, limite: 4, jogadores: ["Kaio", "Lara", "Mel", "Nico"] },
  { titulo: "Segunda Guerra Mundial", quem: "jogador10@quiz.dev", senha: SENHA_TESTE, limite: 8, jogadores: ["Duda", "Enzo"] },
  { titulo: "Copa do Mundo", quem: "jogador7@quiz.dev", senha: SENHA_TESTE, jogadores: ["Fernanda"] },
  { titulo: "Harry Potter", quem: "jogador2@quiz.dev", publica: true, jogadores: ["Gui", "Helena", "Igor", "Júlia"], jogandoNa: 4 },
  { rascunhoDe: "demo@quiz.dev", quem: "demo@quiz.dev", senha: SENHA_TESTE, jogadores: [] }
];

async function idDaConta(email) {
  const { rows } = await pool.query("SELECT id FROM usuarios WHERE email = $1", [email]);
  return rows[0]?.id ?? null;
}

// Quantas perguntas o quiz tem: o telão mostra no resumo da sala.
const PERGUNTAS_ATIVAS =
  "(SELECT COUNT(*) FROM perguntas p WHERE p.quiz_id = q.id AND p.ativa)::int AS perguntas";

async function quizDa(sala) {
  const { rows } = sala.rascunhoDe
    ? await pool.query(
        `SELECT q.id, q.titulo, ${PERGUNTAS_ATIVAS} FROM quizzes q JOIN usuarios u ON u.id = q.usuario_id
          WHERE u.email = $1 AND q.situacao <> 'publicado' ORDER BY q.id LIMIT 1`,
        [sala.rascunhoDe]
      )
    : await pool.query(
        `SELECT q.id, q.titulo, ${PERGUNTAS_ATIVAS} FROM quizzes q
          WHERE q.titulo = $1 AND q.situacao = 'publicado' ORDER BY q.id LIMIT 1`,
        [sala.titulo]
      );
  return rows[0] ?? null;
}

async function abrir(quiz, apresentadorId, { publica = false, senha = null, noCatalogo, limite }) {
  const senhaHash = senha ? await gerarHash(senha) : null;
  for (let i = 0; i < 5; i++) {
    const codigo = gerarCodigo();
    const criou = await salas.criar(codigo, {
      quizId: quiz.id, apresentadorId, titulo: quiz.titulo, publica, senhaHash, noCatalogo,
      limite: limite ?? salas.MAX_JOGADORES, disponiveis: quiz.perguntas
    });
    if (criou) return codigo;
  }
  throw new Error("Não achei um código de sala livre");
}

async function semear() {
  // A conexão do projeto não guarda comando para depois
  // (enableOfflineQueue desligado): espera ela ficar pronta.
  if (redis.status !== "ready") await new Promise((pronto) => redis.once("ready", pronto));

  // A rodada anterior sai antes.
  const antigas = await redis.smembers(CHAVE_SEMEADAS);
  for (const codigo of antigas) await salas.encerrar(codigo);
  await redis.del(CHAVE_SEMEADAS);

  const abertas = [];

  for (const pedido of SALAS) {
    const quiz = await quizDa(pedido);
    const apresentadorId = await idDaConta(pedido.quem);
    if (!apresentadorId) {
      console.log(`Pulei "${pedido.titulo ?? "rascunho"}": a conta ${pedido.quem} não existe (rode npm run semear:catalogo).`);
      continue;
    }
    if (!quiz) {
      console.log(pedido.rascunhoDe
        ? `Pulei a sala de rascunho: ${pedido.rascunhoDe} não tem quiz fora do catálogo.`
        : `Pulei "${pedido.titulo}": o quiz não está no catálogo (rode npm run semear:catalogo).`);
      continue;
    }

    const codigo = await abrir(quiz, apresentadorId, {
      publica: Boolean(pedido.publica),
      senha: pedido.senha ?? null,
      noCatalogo: !pedido.rascunhoDe,
      limite: pedido.limite
    });
    await redis.sadd(CHAVE_SEMEADAS, codigo);

    for (const apelido of pedido.jogadores) {
      await salas.entrar(codigo, { jogadorId: randomUUID(), apelido });
    }

    // Já jogando: as perguntas copiadas e uma delas "no ar".
    if (pedido.jogandoNa) {
      const sala = await salas.ler(codigo);
      const perguntas = partida.montarPartida(await partida.carregarPerguntas(quiz.id), sala);
      await salas.guardarPerguntas(codigo, perguntas);
      await salas.abrirPergunta(codigo, pedido.jogandoNa - 1, Date.now());
    }

    const acesso = pedido.publica ? "pública" : "privada, com senha";
    abertas.push({
      sala: pedido.rascunhoDe ? `${quiz.titulo} (rascunho)` : quiz.titulo,
      acesso,
      codigo,
      jogadores: `${pedido.jogadores.length}/${pedido.limite ?? salas.MAX_JOGADORES}`,
      situacao: pedido.jogandoNa ? `jogando (parada na pergunta ${pedido.jogandoNa})` : "na espera"
    });
  }

  console.table(abertas);
  console.log(`Senha das salas privadas: ${SENHA_TESTE}`);
  console.log("As salas ficam abertas por 6 horas. Para refazer, rode de novo.");
}

semear()
  .catch((erro) => {
    console.error(erro);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
    redis.disconnect();
  });
