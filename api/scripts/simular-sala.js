// ============================================================
// Uma sala "ao vivo" de mentira, para ver o lobby e a partida
// funcionando sem juntar gente
//
// Rode com:  npm run simular:sala      (com o site ligado)
//            Ctrl+C para parar — a sala fecha junto.
//
// O que faz: abre uma sala pública de "Sistema Solar" (do
// catálogo de demonstração) e conecta nela, pelo WebSocket de
// verdade, um apresentador e cinco jogadores-robô — três com conta
// (contas de demonstração: aparecem com o rosto e abrem o perfil) e
// dois sem conta (só o apelido). O apresentador
// começa, mostra o resultado de cada pergunta, avança, e no fim
// começa outra partida na mesma sala — para sempre. Os robôs
// respondem depois de alguns segundos e acertam a maior parte.
//
// Você entra pelo lobby ("Salas abertas") quando quiser: no meio de
// uma pergunta, assiste a ela e joga a próxima; depois do pódio, cai
// na sala de espera da partida seguinte.
//
// Precisa do catálogo de demonstração (npm run semear:catalogo): o
// apresentador é a conta da Nina (jogador11@quiz.dev).
//
// A sala vai direto para o Redis, como em semear:salas — sem contar
// uma abertura do quiz no "mais acessados". As sessões das contas
// também (como o login faria), e saem quando a simulação para. As
// partidas ficam gravadas; os robôs com conta entram no ranking do
// dia como qualquer um (só a primeira partida do dia no quiz vale).
// ============================================================

import "dotenv/config";

import WebSocket from "ws";

import { pool } from "../db/pool.js";
import { redis } from "../src/redis.js";
import * as salas from "../src/tempo-real/salas.js";
import { gerarCodigo } from "../src/util/codigo.js";
import { criarSessao, encerrarSessao, NOME_COOKIE } from "../src/servicos/sessao.js";

const BASE = process.env.SIMULAR_URL ?? `http://localhost:${process.env.PORT ?? 3003}`;
const QUIZ = "Sistema Solar";
const APRESENTADOR = "jogador11@quiz.dev";
// Com conta: o nome que aparece é o da conta (Theo, Bia, Rafa).
const ROBOS = [
  { conta: "jogador14@quiz.dev" },
  { conta: "jogador9@quiz.dev" },
  { conta: "jogador4@quiz.dev" },
  { apelido: "Luna" },
  { apelido: "Juju" }
];
const SEGUNDOS = 15;       // por pergunta: partida de uns 3 minutos
const ACERTO = 0.65;       // quanto os robôs acertam
const PAUSA_RESULTADO = 6; // segundos olhando o resultado antes da próxima
const PAUSA_PODIO = 15;    // segundos no pódio
const PAUSA_ESPERA = 12;   // segundos na sala de espera, para gente nova entrar

// A sala desta simulação, para a próxima rodada fechar a anterior.
const CHAVE_SIMULADA = "salas:simulada";

const esperar = (segundos) => new Promise((pronto) => setTimeout(pronto, segundos * 1000));
const sortear = (min, max) => min + Math.random() * (max - min);
const agora = () => new Date().toLocaleTimeString("pt-BR");
const dizer = (texto) => console.log(`[${agora()}] ${texto}`);

/** Conecta ao WebSocket do site e devolve { enviar, aoReceber, fechada }. */
function conectar(cookie) {
  const url = BASE.replace(/^http/, "ws") + "/ws";
  const socket = new WebSocket(url, { headers: cookie ? { Cookie: cookie } : {} });
  const ouvintes = [];
  socket.on("message", (dados) => {
    const mensagem = JSON.parse(dados);
    for (const ouvinte of ouvintes) ouvinte(mensagem);
  });
  return new Promise((pronto, falhou) => {
    socket.once("open", () => pronto({
      socket,
      enviar: (mensagem) => socket.readyState === 1 && socket.send(JSON.stringify(mensagem)),
      aoReceber: (ouvinte) => ouvintes.push(ouvinte)
    }));
    socket.once("error", falhou);
  });
}

// As sessões abertas aqui, para fechar no fim.
const sessoes = [];

/** Uma sessão para a conta, como o login criaria. Devolve o cookie. */
async function sessaoDe(email) {
  const { rows: [conta] } = await pool.query("SELECT id FROM usuarios WHERE email = $1", [email]);
  if (!conta) throw new Error(`A conta ${email} não existe: rode npm run semear:catalogo.`);
  const token = await criarSessao(conta.id, 6 * 60 * 60);
  sessoes.push(token);
  return `${NOME_COOKIE}=${token}`;
}

async function abrirSala() {
  const { rows: [quiz] } = await pool.query(
    `SELECT q.id, q.titulo,
            (SELECT COUNT(*) FROM perguntas p WHERE p.quiz_id = q.id AND p.ativa)::int AS perguntas
       FROM quizzes q WHERE q.titulo = $1 AND q.situacao = 'publicado' ORDER BY q.id LIMIT 1`, [QUIZ]
  );
  const { rows: [pessoa] } = await pool.query("SELECT id FROM usuarios WHERE email = $1", [APRESENTADOR]);
  if (!quiz || !pessoa) throw new Error(`Falta "${QUIZ}" ou a conta ${APRESENTADOR}: rode npm run semear:catalogo.`);

  // O gabarito, para os robôs acertarem de propósito (o servidor nunca
  // manda a certa para quem joga — eles leem do banco, como um aluno
  // que estudou).
  const { rows } = await pool.query(
    `SELECT a.id, a.correta FROM alternativas a JOIN perguntas p ON p.id = a.pergunta_id WHERE p.quiz_id = $1`,
    [quiz.id]
  );
  const gabarito = new Map(rows.map((r) => [r.id, r.correta]));

  // A sala da rodada anterior sai antes.
  const anterior = await redis.get(CHAVE_SIMULADA);
  if (anterior) await salas.encerrar(anterior);

  for (let i = 0; i < 5; i++) {
    const codigo = gerarCodigo();
    const criou = await salas.criar(codigo, {
      quizId: quiz.id, apresentadorId: pessoa.id, titulo: quiz.titulo,
      segundos: SEGUNDOS, publica: true, noCatalogo: true, limite: 30, disponiveis: quiz.perguntas
    });
    if (criou) {
      await redis.set(CHAVE_SIMULADA, codigo);
      return { codigo, gabarito, titulo: quiz.titulo };
    }
  }
  throw new Error("Não achei um código de sala livre");
}

/** Um jogador-robô: entra, e responde cada pergunta que pode responder. */
async function robo(codigo, { conta, apelido }, gabarito) {
  const conexao = await conectar(conta ? await sessaoDe(conta) : null);
  conexao.aoReceber((mensagem) => {
    if (mensagem.tipo !== "pergunta" || mensagem.espectador) return;
    const certa = mensagem.alternativas.find((a) => gabarito.get(a.id));
    const erradas = mensagem.alternativas.filter((a) => !gabarito.get(a.id));
    const escolha = Math.random() < ACERTO || erradas.length === 0
      ? certa
      : erradas[Math.floor(Math.random() * erradas.length)];
    const demora = sortear(1.5, Math.max(2, Math.min(mensagem.segundos - 1, 10)));
    setTimeout(() => conexao.enviar({ tipo: "responder", alternativaId: escolha.id }), demora * 1000);
  });
  // Com conta, o servidor usa o nome da conta e ignora o apelido.
  conexao.enviar({ tipo: "entrar", codigo, apelido: apelido ?? "Robô" });
  return conexao;
}

/** O apresentador: conduz partida atrás de partida. */
async function apresentar(codigo, cookie) {
  const conexao = await conectar(cookie);
  let proximoPasso = null;

  // Cada fase marca o que fazer depois. A pergunta no ar ninguém
  // fecha: ela fecha sozinha, no servidor (que religa o cronômetro
  // depois de um restart). Quem apresenta só avança depois do resultado.
  conexao.aoReceber(async (mensagem) => {
    // Só a troca de fase cancela o passo marcado ("respondeu" e a
    // lista de jogadores chegam no meio e não mudam nada).
    if (["pergunta", "resultado", "fim"].includes(mensagem.tipo)) clearTimeout(proximoPasso);

    if (mensagem.tipo === "pergunta") {
      dizer(`Pergunta ${mensagem.indice + 1} de ${mensagem.total}: ${mensagem.enunciado}`);
    }

    if (mensagem.tipo === "resultado") {
      const lider = mensagem.placar[0];
      dizer(`  resultado · lidera ${lider?.apelido ?? "—"} (${lider?.pontos ?? 0})`);
      proximoPasso = setTimeout(() => conexao.enviar({ tipo: "proxima" }), PAUSA_RESULTADO * 1000);
    }

    if (mensagem.tipo === "fim") {
      dizer(`Fim! ${mensagem.placar.slice(0, 3).map((p, i) => `${i + 1}º ${p.apelido}`).join(", ")}`);
      await esperar(PAUSA_PODIO);
      conexao.enviar({ tipo: "nova-partida" });
      dizer(`Sala de espera por ${PAUSA_ESPERA} s — dá para entrar agora.`);
      await esperar(PAUSA_ESPERA);
      conexao.enviar({ tipo: "comecar" });
    }

    if (mensagem.tipo === "erro") dizer(`  (servidor: ${mensagem.mensagem})`);
  });

  conexao.enviar({ tipo: "apresentar", codigo });
  return conexao;
}

async function simular() {
  if (redis.status !== "ready") await new Promise((pronto) => redis.once("ready", pronto));

  const cookie = await sessaoDe(APRESENTADOR);
  const { codigo, gabarito, titulo } = await abrirSala();
  dizer(`Sala "${titulo}" aberta: código ${codigo}, pública. Ela aparece em ${BASE}/index.html#salas`);

  const apresentador = await apresentar(codigo, cookie);
  const robos = [];
  for (const quem of ROBOS) robos.push(await robo(codigo, quem, gabarito));

  await esperar(PAUSA_ESPERA);
  apresentador.enviar({ tipo: "comecar" });

  // Se o site cair, a simulação para (e diz por quê) em vez de ficar
  // tentando no escuro.
  apresentador.socket.on("close", async () => {
    dizer("A conexão com o site caiu. Ligue o site e rode de novo.");
    await encerrar(codigo, robos);
  });

  // Ctrl+C: fecha a sala, para ela não ficar no lobby sem ninguém.
  process.on("SIGINT", () => encerrar(codigo, robos));
}

async function encerrar(codigo, robos) {
  for (const r of robos) r.socket.close();
  await salas.encerrar(codigo).catch(() => {});
  await redis.del(CHAVE_SIMULADA).catch(() => {});
  for (const token of sessoes) await encerrarSessao(token).catch(() => {});
  dizer("Sala fechada.");
  await pool.end().catch(() => {});
  redis.disconnect();
  process.exit(0);
}

simular().catch(async (erro) => {
  console.error(erro.message);
  await pool.end().catch(() => {});
  redis.disconnect();
  process.exit(1);
});
