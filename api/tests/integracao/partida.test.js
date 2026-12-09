// ============================================================
// Testes da partida
//
// Rode com:
//   docker compose --profile teste up -d db-teste redis-teste
//   npm run test:integracao
// ============================================================

import "../ajuda/ambiente-teste.js";

import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { prepararBanco, limpar, encerrarConexoes } from "../ajuda/banco.js";
import { subirServidor } from "../ajuda/servidor.js";
import { pool } from "../../db/pool.js";
import { conectar } from "../ajuda/cliente-ws.js";
import { MIN_PERGUNTAS } from "../../src/util/validacao.js";
import { esquecerCronometro } from "../../src/tempo-real/partida.js";

let servidor;
let cliente;
let baseWs;
let abertas = [];
let salas = [];

before(async () => {
  await prepararBanco();
  ({ servidor, cliente, baseWs } = await subirServidor());
});

beforeEach(async () => {
  await limpar();
  await cliente.post("/api/usuarios", {
    nome: "Apresentador",
    email: "dono@exemplo.com",
    senha: "uma-senha-boa"
  });
});

afterEach(async () => {
  for (const conexao of abertas) await conexao.fechar().catch(() => {});
  abertas = [];

  // Teste que deixa uma pergunta no ar deixa também o cronômetro
  // dela correndo. Dez segundos depois ele fecha a pergunta — às
  // vezes já com o Redis desligado no fim da suíte, e cada um
  // virava um "Connection is closed" no log de uma suíte que passou.
  for (const codigo of salas) esquecerCronometro(codigo);
  salas = [];
});

after(async () => {
  servidor.close();

  // Fechar o servidor derruba os WebSockets, e cada queda dispara
  // um handler que ainda escreve no Redis (marcar offline,
  // avisar a sala). Se a conexão com o Redis fechar antes desses
  // handlers terminarem, eles falham com "Connection is closed"
  // — e a suíte inteira é reprovada por um erro que aconteceu
  // DEPOIS dos testes passarem.
  await new Promise((resolver) => setTimeout(resolver, 300));

  await encerrarConexoes();
});

async function abrir(opcoes) {
  const conexao = await conectar(baseWs, opcoes);
  abertas.push(conexao);
  return conexao;
}

// Quantas perguntas a partida de teste tem: o mínimo exigido.
// As duas primeiras são as que os testes examinam; o resto é
// enchimento para o quiz poder existir.
const TOTAL = MIN_PERGUNTAS;
const SENHA_RASCUNHO = "senha-do-rascunho";

/** Perguntas de enchimento, depois das duas que os testes olham. */
function enchimento(quantas) {
  return Array.from({ length: quantas }, (_, i) => ({
    enunciado: `Extra ${i + 1}`,
    segundos: 10,
    alternativas: [
      { texto: "Certa", correta: true },
      { texto: "Errada", correta: false }
    ]
  }));
}

/**
 * Monta um quiz com o mínimo de perguntas e abre a sala.
 *
 * Tempo curto (10 segundos, o mínimo que o banco aceita) para o
 * teste do tempo esgotado não demorar meio minuto.
 */
async function prepararPartida({ publicar = true, total = TOTAL, config = {} } = {}) {
  const { dados: criado } = await cliente.post("/api/quizzes", {
    titulo: "Geografia",
    perguntas: [
      {
        enunciado: "Capital do Brasil?",
        segundos: 10,
        alternativas: [
          { texto: "Brasília", correta: true },
          { texto: "São Paulo", correta: false },
          { texto: "Recife", correta: false }
        ]
      },
      {
        enunciado: "Maior rio do mundo?",
        segundos: 10,
        alternativas: [
          { texto: "Nilo", correta: false },
          { texto: "Amazonas", correta: true }
        ]
      },
      ...enchimento(total - 2)
    ]
  });

  // Publicado por padrão: é o caso em que a partida vale ranking
  // e nota. O teste de rascunho pede { publicar: false }.
  if (publicar) {
    const { dados: aprovacao } = await cliente.post(`/api/quizzes/${criado.quiz.id}/publicar`);
    assert.equal(aprovacao.quiz.situacao, "publicado");
  }

  // Rascunho só abre sala privada, e sala privada sempre tem senha.
  const acesso = publicar ? {} : { senha: SENHA_RASCUNHO };
  const { dados } = await cliente.post("/api/salas", { quiz_id: criado.quiz.id, ...acesso, ...config });
  salas.push(dados.sala.codigo);
  const cookie = cliente.cookieAtual;

  const host = await abrir({ cookie });
  host.enviar({ tipo: "apresentar", codigo: dados.sala.codigo });
  await host.esperar("bem-vindo");

  return { codigo: dados.sala.codigo, host, cookie };
}

async function entrarJogador(codigo, apelido) {
  const jogador = await abrir();
  jogador.enviar({ tipo: "entrar", codigo, apelido });
  const bemVindo = await jogador.esperar("bem-vindo");
  return { ...jogador, id: bemVindo.voce.id, esperar: jogador.esperar, enviar: jogador.enviar };
}

describe("começar a partida", () => {
  it("transmite a pergunta para todo mundo", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });

    const paraOHost = await host.esperar("pergunta");
    const paraAna = await ana.esperar("pergunta");

    assert.equal(paraOHost.enunciado, "Capital do Brasil?");
    assert.equal(paraAna.enunciado, "Capital do Brasil?");
    assert.equal(paraAna.indice, 0);
    assert.equal(paraAna.total, TOTAL);
  });

  it("NUNCA manda qual alternativa é a correta", async () => {
    // O teste mais importante deste arquivo. Mandar o gabarito e
    // "esconder na tela" entrega o jogo para quem abrir o
    // inspetor do navegador — e é um erro de uma linha só: um
    // `.map` esquecido no servidor.
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");

    for (const alternativa of pergunta.alternativas) {
      assert.deepEqual(
        Object.keys(alternativa).sort(),
        ["id", "texto"],
        "a alternativa não pode carregar mais nada além de id e texto"
      );
    }

    // E por via das dúvidas, a mensagem inteira não pode conter
    // a palavra em lugar nenhum.
    assert.ok(!JSON.stringify(pergunta).includes("correta"));
  });

  it("recusa começar com a sala vazia", async () => {
    const { host } = await prepararPartida();

    host.enviar({ tipo: "comecar" });

    const erro = await host.esperar("erro");
    assert.equal(erro.codigo, "sala-vazia");
  });

  it("só o apresentador começa", async () => {
    const { codigo } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    ana.enviar({ tipo: "comecar" });

    const erro = await ana.esperar("erro");
    assert.equal(erro.codigo, "nao-autorizado");
  });
});

describe("responder", () => {
  it("confirma o recebimento sem dizer se acertou", async () => {
    // Saber na hora permitiria avisar o colega do lado.
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");

    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });

    const confirmacao = await ana.esperar("resposta-recebida");
    assert.ok(!JSON.stringify(confirmacao).includes("acert"));
  });

  it("dá para trocar de resposta até a pergunta fechar: vale a última, e conta uma vez só", async () => {
    // Trocar não dá vantagem: ninguém sabe se acertou antes de a
    // pergunta fechar. Antes, a primeira era a que valia.
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    const bruno = await entrarJogador(codigo, "Bruno"); // para a pergunta não fechar sozinha

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");
    await bruno.esperar("pergunta");
    const certa = pergunta.alternativas.find((a) => a.texto === "Brasília");
    const errada = pergunta.alternativas.find((a) => a.texto === "Recife");

    ana.enviar({ tipo: "responder", alternativaId: errada.id });
    assert.equal((await ana.esperar("resposta-recebida")).alternativaId, errada.id);
    assert.equal((await host.esperar("respondeu")).quantos, 1);

    // Mudou de ideia: a confirmação diz qual ficou valendo, e o
    // número de quem respondeu não sobe.
    ana.enviar({ tipo: "responder", alternativaId: certa.id });
    assert.equal((await ana.esperar("resposta-recebida")).alternativaId, certa.id);
    await assert.rejects(host.esperar("respondeu", 300));

    bruno.enviar({ tipo: "responder", alternativaId: errada.id });
    assert.equal((await host.esperar("respondeu")).quantos, 2);

    const meu = await ana.esperar("sua-resposta");
    assert.equal(meu.acertou, true);
    assert.equal(meu.alternativaId, certa.id);
  });

  it("avisa o apresentador quantos já responderam", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    await entrarJogador(codigo, "Bruno");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");

    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });

    const aviso = await host.esperar("respondeu");
    assert.equal(aviso.quantos, 1);
    assert.equal(aviso.total, 2);
  });

  it("fecha a pergunta sozinha quando todos responderam", async () => {
    // Esperar o cronômetro com a sala inteira já decidida é tempo
    // morto numa apresentação.
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");

    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });

    const resultado = await host.esperar("resultado");
    assert.equal(resultado.indice, 0);
  });
});

describe("resultado e pontuação", () => {
  it("conta quem escolheu cada alternativa e revela a certa", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    const bruno = await entrarJogador(codigo, "Bruno");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");
    await bruno.esperar("pergunta");

    const correta = pergunta.alternativas[0]; // "Brasília"
    const errada = pergunta.alternativas[1];

    ana.enviar({ tipo: "responder", alternativaId: correta.id });
    bruno.enviar({ tipo: "responder", alternativaId: errada.id });

    const resultado = await host.esperar("resultado");

    assert.equal(resultado.alternativaCorretaId, correta.id);

    const porTexto = Object.fromEntries(
      resultado.distribuicao.map((d) => [d.texto, d.escolhas])
    );

    assert.equal(porTexto["Brasília"], 1);
    assert.equal(porTexto["São Paulo"], 1);
    assert.equal(porTexto["Recife"], 0);
  });

  it("dá pontos a quem acertou e zero a quem errou", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    const bruno = await entrarJogador(codigo, "Bruno");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");
    await bruno.esperar("pergunta");

    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });
    bruno.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[1].id });

    const resultado = await host.esperar("resultado");
    const placar = Object.fromEntries(resultado.placar.map((p) => [p.apelido, p.pontos]));

    assert.ok(placar.Ana > 0, "quem acertou deveria pontuar");
    assert.equal(placar.Bruno, 0);
  });

  it("cada jogador recebe só o resultado dele", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    const bruno = await entrarJogador(codigo, "Bruno");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");
    await bruno.esperar("pergunta");

    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });
    bruno.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[1].id });

    const daAna = await ana.esperar("sua-resposta");
    const doBruno = await bruno.esperar("sua-resposta");

    assert.equal(daAna.acertou, true);
    assert.ok(daAna.ganhos > 0);

    assert.equal(doBruno.acertou, false);
    assert.equal(doBruno.ganhos, 0);
  });

  it("manda o resultado pessoal ANTES do resultado da sala", async () => {
    // A ordem importa para a tela: ela desenha o veredito
    // ("acertou!") ao receber o resultado da sala, e precisa já
    // saber o que aconteceu com aquele jogador. Na ordem
    // inversa, quem tinha acabado de pontuar via "você não
    // respondeu" — aconteceu de verdade no primeiro teste no
    // navegador.
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    const ordem = [];
    ana.socket.on("message", (dados) => {
      const tipo = JSON.parse(dados).tipo;
      if (tipo === "sua-resposta" || tipo === "resultado") ordem.push(tipo);
    });

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");

    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });
    await host.esperar("resultado");
    await new Promise((r) => setTimeout(r, 200));

    assert.deepEqual(ordem, ["sua-resposta", "resultado"]);
  });

  it("quem acerta mais rápido ganha mais", async () => {
    // É a metade da pontuação que depende do tempo. Sem ela, o
    // placar empataria sempre que todos acertassem.
    const { codigo, host } = await prepararPartida();
    const rapida = await entrarJogador(codigo, "Ana");
    const lento = await entrarJogador(codigo, "Bruno");

    host.enviar({ tipo: "comecar" });
    const pergunta = await rapida.esperar("pergunta");
    await lento.esperar("pergunta");

    const correta = pergunta.alternativas[0];

    rapida.enviar({ tipo: "responder", alternativaId: correta.id });
    await rapida.esperar("resposta-recebida");

    await new Promise((r) => setTimeout(r, 1500));

    lento.enviar({ tipo: "responder", alternativaId: correta.id });

    const resultado = await host.esperar("resultado");
    const placar = Object.fromEntries(resultado.placar.map((p) => [p.apelido, p.pontos]));

    assert.ok(
      placar.Ana > placar.Bruno,
      `Ana (${placar.Ana}) deveria ter mais que Bruno (${placar.Bruno})`
    );
  });
});

describe("avançar e terminar", () => {
  it("vai para a pergunta seguinte", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const primeira = await ana.esperar("pergunta");

    ana.enviar({ tipo: "responder", alternativaId: primeira.alternativas[0].id });
    await host.esperar("resultado");

    host.enviar({ tipo: "proxima" });

    const segunda = await ana.esperar("pergunta");
    assert.equal(segunda.enunciado, "Maior rio do mundo?");
    assert.equal(segunda.indice, 1);
  });

  it("termina com o placar final depois da última", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    for (let i = 0; i < TOTAL; i++) {
      host.enviar(i === 0 ? { tipo: "comecar" } : { tipo: "proxima" });

      const pergunta = await ana.esperar("pergunta");
      ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });

      const resultado = await host.esperar("resultado");
      assert.equal(resultado.ultima, i === TOTAL - 1);
    }

    host.enviar({ tipo: "proxima" });

    const fim = await host.esperar("fim");
    assert.equal(fim.placar[0].apelido, "Ana");
  });
});

/** Joga todas as perguntas com todos respondendo a primeira alternativa. */
async function jogarAteOFim(host, jogadores) {
  for (let i = 0; i < TOTAL; i++) {
    host.enviar(i === 0 ? { tipo: "comecar" } : { tipo: "proxima" });

    for (const jogador of jogadores) {
      const pergunta = await jogador.esperar("pergunta");
      jogador.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });
    }

    await host.esperar("resultado");
  }

  host.enviar({ tipo: "proxima" });
  for (const jogador of jogadores) await jogador.esperar("fim");
  return host.esperar("fim");
}

describe("depois do fim: ranking e avaliação", () => {
  it("jogador sem conta joga, mas não entra no ranking do dia", async () => {
    // Sem conta, "Ana" é só um apelido: somar todos os "Ana" do
    // dia juntaria pessoas diferentes.
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    await jogarAteOFim(host, [ana]);

    cliente.esquecerCookie();
    const { status, dados } = await cliente.get("/api/ranking/hoje");

    assert.equal(status, 200);
    assert.deepEqual(dados.jogadores, []);
  });

  it("jogador com conta entra no ranking, com os pontos do dia somados", async () => {
    const hostCookie = cliente.cookieAtual;

    // A conta do jogador. Cadastrar já loga — guardamos o cookie
    // dele e devolvemos o do apresentador ao cliente HTTP.
    await cliente.post("/api/usuarios", {
      nome: "Beatriz",
      email: "bia@exemplo.com",
      senha: "uma-senha-boa"
    });
    const biaCookie = cliente.cookieAtual;
    cliente.definirCookie(hostCookie);

    let total = 0;

    for (let partida = 0; partida < 2; partida++) {
      const { codigo, host } = await prepararPartida();

      const conexao = await abrir({ cookie: biaCookie });
      conexao.enviar({ tipo: "entrar", codigo, apelido: partida === 0 ? "Bia" : "biazinha" });
      await conexao.esperar("bem-vindo");

      const fim = await jogarAteOFim(host, [conexao]);
      total += fim.placar[0].pontos;
    }

    cliente.esquecerCookie();
    const { dados } = await cliente.get("/api/ranking/hoje");

    assert.equal(dados.jogadores.length, 1);
    // O nome é o da conta, não o apelido de nenhuma das partidas.
    assert.equal(dados.jogadores[0].nome, "Beatriz");
    assert.equal(dados.jogadores[0].partidas, 2);
    assert.equal(dados.jogadores[0].pontos, total);

    // E o perfil dela enxerga as mesmas partidas.
    cliente.definirCookie(biaCookie);
    const { dados: perfil } = await cliente.get("/api/usuarios/eu/perfil");
    assert.equal(perfil.perfil.partidas, 2);
    assert.equal(perfil.perfil.pontos, total);
  });

  it("o jogador avalia depois do fim, e a nota entra na média do quiz", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    const bia = await entrarJogador(codigo, "Bia");

    await jogarAteOFim(host, [ana, bia]);

    ana.enviar({ tipo: "avaliar", nota: 5 });
    await ana.esperar("avaliacao-recebida");
    bia.enviar({ tipo: "avaliar", nota: 4 });
    await bia.esperar("avaliacao-recebida");

    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes[0].nota, 4.5);
    assert.equal(dados.quizzes[0].avaliacoes, 2);
  });

  it("votar de novo troca a nota, não soma outra", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    await jogarAteOFim(host, [ana]);

    ana.enviar({ tipo: "avaliar", nota: 2 });
    await ana.esperar("avaliacao-recebida");
    ana.enviar({ tipo: "avaliar", nota: 5 });
    await ana.esperar("avaliacao-recebida");

    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes[0].nota, 5);
    assert.equal(dados.quizzes[0].avaliacoes, 1);
  });

  it("recusa avaliar antes de a partida terminar", async () => {
    // Nota de quem não jogou até o fim seria o jeito mais barato
    // de inflar ou afundar um quiz.
    const { codigo } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    ana.enviar({ tipo: "avaliar", nota: 1 });
    const erro = await ana.esperar("erro");

    assert.equal(erro.codigo, "partida-nao-terminou");
  });

  it("recusa nota fora de 1 a 5", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    await jogarAteOFim(host, [ana]);

    ana.enviar({ tipo: "avaliar", nota: 10 });
    const erro = await ana.esperar("erro");

    assert.equal(erro.codigo, "nota-invalida");
  });
});

describe("fechamento da pergunta", () => {
  it("duas respostas simultâneas não fecham a pergunta duas vezes", async () => {
    // Era um bug: as duas últimas respostas viam "todo mundo
    // respondeu" e fechavam a pergunta cada uma — a sala recebia
    // dois resultados e quem acertou ganhava os pontos em dobro.
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    const bia = await entrarJogador(codigo, "Bia");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");
    await bia.esperar("pergunta");

    // As duas no mesmo tique.
    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });
    bia.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });

    const resultado = await host.esperar("resultado");

    // Nenhum segundo resultado deve chegar.
    await assert.rejects(host.esperar("resultado", 800));

    // E os pontos são de UM acerto: no máximo 1000.
    for (const linha of resultado.placar) {
      assert.ok(linha.pontos <= 1000, `${linha.apelido} ficou com ${linha.pontos}`);
    }
  });
});

describe("partida de rascunho", () => {
  it("joga normalmente, mas não vale ranking nem nota", async () => {
    // Senão o dono jogaria o próprio rascunho sabendo as respostas
    // e o publicaria depois, já com pontos e nota 5.
    const hostCookie = cliente.cookieAtual;
    await cliente.post("/api/usuarios", {
      nome: "Amiga",
      email: "amiga@exemplo.com",
      senha: "uma-senha-boa"
    });
    const amigaCookie = cliente.cookieAtual;
    cliente.definirCookie(hostCookie);

    const { codigo, host } = await prepararPartida({ publicar: false });

    const amiga = await abrir({ cookie: amigaCookie });
    amiga.enviar({ tipo: "entrar", codigo, apelido: "Amiga", senha: SENHA_RASCUNHO });
    await amiga.esperar("bem-vindo");

    const fim = await jogarAteOFim(host, [amiga]);
    assert.ok(fim.placar[0].pontos > 0, "a partida em si funciona");

    amiga.enviar({ tipo: "avaliar", nota: 5 });
    await amiga.esperar("avaliacao-recebida");

    cliente.esquecerCookie();
    const { dados } = await cliente.get("/api/ranking/hoje");
    assert.deepEqual(dados.jogadores, []);

    cliente.definirCookie(hostCookie);
    const { dados: meus } = await cliente.get("/api/quizzes?meus=1");
    assert.equal(meus.quizzes[0].avaliacoes, 0);
  });
});

describe("partida com quantidade e tempo escolhidos", () => {
  it("sorteia a quantidade pedida entre as perguntas do quiz", async () => {
    // Quiz com 14; a partida pede 10.
    const { codigo, host } = await prepararPartida({ total: 14, config: { quantidade: 10 } });
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const primeira = await ana.esperar("pergunta");

    assert.equal(primeira.total, 10);
  });

  it("usa o mesmo tempo escolhido em todas as perguntas", async () => {
    const { codigo, host } = await prepararPartida({ config: { segundos: 15 } });
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const primeira = await ana.esperar("pergunta");
    assert.equal(primeira.segundos, 15);

    ana.enviar({ tipo: "responder", alternativaId: primeira.alternativas[0].id });
    await host.esperar("resultado");
    host.enviar({ tipo: "proxima" });

    const segunda = await ana.esperar("pergunta");
    assert.equal(segunda.segundos, 15);
  });

  it("sem configuração, entram todas, cada uma com o seu tempo", async () => {
    const { codigo, host } = await prepararPartida({ total: 12 });
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const primeira = await ana.esperar("pergunta");

    assert.equal(primeira.total, 12);
    assert.equal(primeira.segundos, 10);
  });
});

/** Abre outra sala para um quiz que já existe (e já foi publicado). */
async function abrirSalaDe(quizId) {
  const { dados } = await cliente.post("/api/salas", { quiz_id: quizId });
  salas.push(dados.sala.codigo);
  const host = await abrir({ cookie: cliente.cookieAtual });
  host.enviar({ tipo: "apresentar", codigo: dados.sala.codigo });
  await host.esperar("bem-vindo");
  return { codigo: dados.sala.codigo, host };
}

async function entrarComConta(codigo, cookie, apelido) {
  const conexao = await abrir({ cookie });
  conexao.enviar({ tipo: "entrar", codigo, apelido });
  await conexao.esperar("bem-vindo");
  return conexao;
}

describe("entrar com conta", () => {
  it("a lista da sala leva o rosto de quem joga com conta; sem conta ou anônimo, só o apelido", async () => {
    const hostCookie = cliente.cookieAtual;
    await cliente.post("/api/usuarios", { nome: "Carla", email: "carla@exemplo.com", senha: "uma-senha-boa" });
    const carlaCookie = cliente.cookieAtual;
    cliente.definirCookie(hostCookie);

    const { codigo, host } = await prepararPartida();
    await entrarComConta(codigo, carlaCookie, "qualquer");
    await entrarJogador(codigo, "Zé");

    /** A lista mais recente que o telão recebeu, quando tiver `n` pessoas. */
    async function listaCom(n) {
      for (;;) {
        const { jogadores } = await host.esperar("jogadores");
        if (jogadores.length === n) return jogadores;
      }
    }

    const lista = await listaCom(2);
    const carla = lista.find((j) => j.apelido === "Carla");
    const ze = lista.find((j) => j.apelido === "Zé");
    const { rows: [conta] } = await pool.query("SELECT id FROM usuarios WHERE email = 'carla@exemplo.com'");
    assert.equal(carla.usuarioId, conta.id);
    assert.ok("foto" in carla && "cor" in carla);
    assert.equal(ze.usuarioId, undefined, "sem conta não há perfil para abrir");

    // Quem escolheu aparecer como anônimo não leva o perfil junto.
    await pool.query("UPDATE usuarios SET anonimo = TRUE WHERE id = $1", [conta.id]);
    await entrarJogador(codigo, "Lia");
    const depois = await listaCom(3);
    assert.equal(depois.find((j) => j.apelido === "Carla").usuarioId, undefined);
  });

  it("quem apresenta não entra na própria sala como jogador", async () => {
    const { codigo, cookie } = await prepararPartida();

    const eu = await abrir({ cookie });
    eu.enviar({ tipo: "entrar", codigo, apelido: "Eu mesmo" });

    const erro = await eu.esperar("erro");
    assert.equal(erro.codigo, "apresentador-na-sala");

    const { dados } = await cliente.get(`/api/salas/${codigo}`);
    assert.equal(dados.sala.voce_apresenta, true);
  });

  it("logado, entra com o nome da conta, não com o apelido mandado", async () => {
    const hostCookie = cliente.cookieAtual;
    await cliente.post("/api/usuarios", { nome: "Beatriz", email: "bia@exemplo.com", senha: "uma-senha-boa" });
    const biaCookie = cliente.cookieAtual;
    cliente.definirCookie(hostCookie);

    const { codigo } = await prepararPartida();
    const bia = await abrir({ cookie: biaCookie });
    bia.enviar({ tipo: "entrar", codigo, apelido: "qualquer coisa" });

    const bemVindo = await bia.esperar("bem-vindo");
    assert.equal(bemVindo.voce.apelido, "Beatriz");
    assert.equal(bemVindo.voce.comConta, true);
  });

  it("nome da conta já usado na sala: a conta ganha um número, ninguém é recusado", async () => {
    const hostCookie = cliente.cookieAtual;
    await cliente.post("/api/usuarios", { nome: "Beatriz", email: "bia@exemplo.com", senha: "uma-senha-boa" });
    const biaCookie = cliente.cookieAtual;
    cliente.definirCookie(hostCookie);

    const { codigo } = await prepararPartida();

    // Alguém sem conta chega antes e escolhe o mesmo nome.
    await entrarJogador(codigo, "beatriz");

    const bia = await abrir({ cookie: biaCookie });
    bia.enviar({ tipo: "entrar", codigo, apelido: "x" });
    assert.equal((await bia.esperar("bem-vindo")).voce.apelido, "Beatriz 2");

    // E a primeira, abrindo de novo, volta como "Beatriz 2".
    const deNovo = await abrir({ cookie: biaCookie });
    deNovo.enviar({ tipo: "entrar", codigo, apelido: "x" });
    const volta = await deNovo.esperar("bem-vindo");
    assert.equal(volta.voce.apelido, "Beatriz 2");
    assert.equal(volta.voce.retomou, true);
  });

  it("a mesma conta abrindo de novo volta ao mesmo lugar", async () => {
    const hostCookie = cliente.cookieAtual;
    await cliente.post("/api/usuarios", { nome: "Beatriz", email: "bia@exemplo.com", senha: "uma-senha-boa" });
    const biaCookie = cliente.cookieAtual;
    cliente.definirCookie(hostCookie);

    const { codigo } = await prepararPartida();
    await entrarComConta(codigo, biaCookie, "x");

    const outra = await abrir({ cookie: biaCookie });
    outra.enviar({ tipo: "entrar", codigo, apelido: "y" });
    const bemVindo = await outra.esperar("bem-vindo");

    assert.equal(bemVindo.voce.retomou, true);
    assert.equal(bemVindo.voce.apelido, "Beatriz");
  });
});

describe("ranking: travas contra inflar pontos", () => {
  it("repetir o mesmo quiz no dia só vale a primeira partida", async () => {
    const hostCookie = cliente.cookieAtual;
    await cliente.post("/api/usuarios", { nome: "Beatriz", email: "bia@exemplo.com", senha: "uma-senha-boa" });
    const biaCookie = cliente.cookieAtual;
    cliente.definirCookie(hostCookie);

    const primeira = await prepararPartida();
    const { rows } = await pool.query("SELECT id FROM quizzes ORDER BY id DESC LIMIT 1");
    const quizId = rows[0].id;

    const fim1 = await jogarAteOFim(primeira.host, [await entrarComConta(primeira.codigo, biaCookie, "Bia")]);

    const segunda = await abrirSalaDe(quizId);
    await jogarAteOFim(segunda.host, [await entrarComConta(segunda.codigo, biaCookie, "Bia")]);

    cliente.esquecerCookie();
    const { dados } = await cliente.get("/api/ranking/hoje");
    assert.equal(dados.jogadores.length, 1);
    assert.equal(dados.jogadores[0].partidas, 1);
    assert.equal(dados.jogadores[0].pontos, fim1.placar[0].pontos);

    // O histórico mostra as duas, dizendo qual valeu.
    cliente.definirCookie(biaCookie);
    const { dados: historico } = await cliente.get("/api/usuarios/eu/partidas");
    assert.deepEqual(historico.partidas.map((p) => p.valeu), [false, true]);
    assert.equal(historico.partidas[0].quiz, "Geografia");
    assert.equal(historico.partidas[0].posicao, 1);
    assert.equal(historico.partidas[0].jogadores, 1);
  });

  it("o autor não pontua no próprio quiz", async () => {
    const donoCookie = cliente.cookieAtual;
    await prepararPartida();
    const { rows } = await pool.query("SELECT id FROM quizzes ORDER BY id DESC LIMIT 1");

    // Outra pessoa apresenta o quiz dele, e o dono entra para jogar.
    await cliente.post("/api/usuarios", { nome: "Carla", email: "carla@exemplo.com", senha: "uma-senha-boa" });
    const { codigo, host } = await abrirSalaDe(rows[0].id);

    await jogarAteOFim(host, [await entrarComConta(codigo, donoCookie, "Eu mesmo")]);

    cliente.esquecerCookie();
    const { dados } = await cliente.get("/api/ranking/hoje");
    assert.deepEqual(dados.jogadores, []);
  });

  it("semana e sempre somam as mesmas partidas; período inventado não existe", async () => {
    const hostCookie = cliente.cookieAtual;
    await cliente.post("/api/usuarios", { nome: "Beatriz", email: "bia@exemplo.com", senha: "uma-senha-boa" });
    const biaCookie = cliente.cookieAtual;
    cliente.definirCookie(hostCookie);

    const { codigo, host } = await prepararPartida();
    await jogarAteOFim(host, [await entrarComConta(codigo, biaCookie, "Bia")]);

    // Uma partida de dez dias atrás: fora do dia e da semana.
    await pool.query(
      `INSERT INTO resultados (quiz_id, sala, jogador_id, apelido, pontos, posicao, usuario_id, vale_ranking, terminado_em)
       SELECT quiz_id, 'ANTIGA', 'x', 'Bia', 5000, 1, usuario_id, TRUE, now() - interval '10 days'
         FROM resultados LIMIT 1`
    );

    cliente.esquecerCookie();
    const hoje = (await cliente.get("/api/ranking/hoje")).dados.jogadores[0].pontos;
    const semana = (await cliente.get("/api/ranking/semana")).dados.jogadores[0].pontos;
    const sempre = (await cliente.get("/api/ranking/sempre")).dados.jogadores[0].pontos;

    assert.equal(semana, hoje);
    assert.equal(sempre, hoje + 5000);
    assert.equal((await cliente.get("/api/ranking/ano")).status, 404);
  });
});

describe("sequência de acertos", () => {
  it("acertar seguido rende bônus; errar zera", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    // Capital do Brasil: Brasília é a primeira (certa).
    host.enviar({ tipo: "comecar" });
    let pergunta = await ana.esperar("pergunta");
    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });
    const primeira = await ana.esperar("sua-resposta");
    assert.equal(primeira.acertou, true);
    assert.equal(primeira.sequencia, 1);
    assert.equal(primeira.bonus, 0);

    // Maior rio: Amazonas é a segunda (certa) — dois seguidos, +10%.
    host.enviar({ tipo: "proxima" });
    pergunta = await ana.esperar("pergunta");
    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[1].id });
    const segunda = await ana.esperar("sua-resposta");
    assert.equal(segunda.sequencia, 2);
    assert.ok(segunda.bonus > 0);
    assert.equal(segunda.bonus, Math.round((segunda.ganhos - segunda.bonus) * 0.1));

    // Enchimento: a certa é a primeira; responder a segunda erra e zera.
    host.enviar({ tipo: "proxima" });
    pergunta = await ana.esperar("pergunta");
    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[1].id });
    const terceira = await ana.esperar("sua-resposta");
    assert.equal(terceira.acertou, false);
    assert.equal(terceira.sequencia, 0);

    // Acertar de novo recomeça do 1, sem bônus.
    host.enviar({ tipo: "proxima" });
    pergunta = await ana.esperar("pergunta");
    ana.enviar({ tipo: "responder", alternativaId: pergunta.alternativas[0].id });
    const quarta = await ana.esperar("sua-resposta");
    assert.equal(quarta.sequencia, 1);
    assert.equal(quarta.bonus, 0);
  });
});

// ============================================================
// Voltar à sala com a partida andando
//
// Antes, quem recarregava a página no meio de uma pergunta caía na
// tela de entrada e ficava lá até a PRÓXIMA — perdia a que estava
// no ar e parecia ter sido expulso. O servidor só mandava o
// "bem-vindo"; a tela do jogador esperava a pergunta seguinte para
// trocar de tela.
// ============================================================

/** A aba recarrega: conexão nova, com o id que ela tinha guardado. */
async function voltar(codigo, jogador, apelido) {
  await jogador.fechar();
  const volta = await abrir();
  volta.enviar({ tipo: "entrar", codigo, apelido, jogadorId: jogador.id });
  const bemVindo = await volta.esperar("bem-vindo");
  assert.equal(bemVindo.voce.retomou, true);
  return volta;
}

describe("voltar à sala com a partida andando", () => {
  it("no meio da pergunta: recebe a pergunta de novo, com o tempo que sobra e a escolha que fez", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    // Com a Bia, a resposta da Ana não fecha a pergunta.
    const bia = await entrarJogador(codigo, "Bia");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");
    await bia.esperar("pergunta");

    const brasilia = pergunta.alternativas.find((a) => a.texto === "Brasília");
    ana.enviar({ tipo: "responder", alternativaId: brasilia.id });
    await ana.esperar("resposta-recebida");

    const volta = await voltar(codigo, ana, "Ana");
    const denovo = await volta.esperar("pergunta");

    assert.equal(denovo.indice, 0);
    assert.equal(denovo.enunciado, "Capital do Brasil?");
    assert.ok(denovo.segundos >= 1 && denovo.segundos <= 10, `sobram ${denovo.segundos} s`);
    assert.equal(denovo.suaResposta, brasilia.id);
    // A regra de sempre vale para o reenvio: o gabarito não viaja.
    assert.ok(denovo.alternativas.every((a) => !("correta" in a)));
    // Já tinha respondido: a tela trava em vez de oferecer outra resposta.
    await volta.esperar("resposta-recebida");

    // E quem não tinha respondido volta com nada marcado, e responde.
    const biaVolta = await voltar(codigo, bia, "Bia");
    const daBia = await biaVolta.esperar("pergunta");
    assert.equal(daBia.suaResposta, null);
    biaVolta.enviar({ tipo: "responder", alternativaId: brasilia.id });

    // As duas responderam: a pergunta fecha e a Ana, na conexão nova, vê.
    const resultado = await volta.esperar("resultado");
    assert.equal(resultado.indice, 0);
    assert.deepEqual(resultado.placar.map((p) => p.apelido).sort(), ["Ana", "Bia"]);
  });

  it("no resultado: recebe o próprio veredito e o resultado da sala, iguais aos que perdeu", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    const bia = await entrarJogador(codigo, "Bia");

    host.enviar({ tipo: "comecar" });
    const pergunta = await ana.esperar("pergunta");
    await bia.esperar("pergunta");
    const certa = pergunta.alternativas.find((a) => a.texto === "Brasília");
    const errada = pergunta.alternativas.find((a) => a.texto === "Recife");
    ana.enviar({ tipo: "responder", alternativaId: certa.id });
    bia.enviar({ tipo: "responder", alternativaId: errada.id });

    const antes = await ana.esperar("sua-resposta");
    const resultadoAntes = await ana.esperar("resultado");

    const volta = await voltar(codigo, ana, "Ana");
    const meu = await volta.esperar("sua-resposta");
    const resultado = await volta.esperar("resultado");

    assert.deepEqual({ ...meu, tipo: undefined }, { ...antes, tipo: undefined });
    assert.equal(meu.acertou, true);
    assert.ok(meu.ganhos > 0);
    assert.deepEqual(resultado.distribuicao, resultadoAntes.distribuicao);
    assert.deepEqual(resultado.placar, resultadoAntes.placar);
    assert.equal(resultado.alternativaCorretaId, certa.id);
  });

  it("na sala de espera, nada além do bem-vindo", async () => {
    const { codigo } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    const volta = await voltar(codigo, ana, "Ana");

    await assert.rejects(volta.esperar("pergunta", 300));
    await assert.rejects(volta.esperar("resultado", 50));
  });
});

// ============================================================
// Encerrar a partida antes da última pergunta
// ============================================================

describe("encerrar a partida antes do fim", () => {
  it("no meio da pergunta: vai ao pódio com o placar de antes, e a pergunta no ar não conta", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    const bia = await entrarJogador(codigo, "Bia");

    // Pergunta 1 inteira: as duas pontuam.
    host.enviar({ tipo: "comecar" });
    for (const jogadora of [ana, bia]) {
      const p = await jogadora.esperar("pergunta");
      jogadora.enviar({ tipo: "responder", alternativaId: p.alternativas.find((a) => a.texto === "Brasília").id });
    }
    const depoisDaPrimeira = await host.esperar("resultado");

    // Pergunta 2 no ar; só a Ana responde (certo) antes de encerrar.
    host.enviar({ tipo: "proxima" });
    const segunda = await ana.esperar("pergunta");
    await bia.esperar("pergunta");
    ana.enviar({ tipo: "responder", alternativaId: segunda.alternativas.find((a) => a.texto === "Amazonas").id });
    await ana.esperar("resposta-recebida");

    host.enviar({ tipo: "encerrar-partida" });

    const fim = await host.esperar("fim");
    await ana.esperar("fim");
    await bia.esperar("fim");
    assert.deepEqual(fim.placar, depoisDaPrimeira.placar);

    // Gravado como qualquer fim: vale ranking e libera a avaliação.
    const { rows } = await pool.query(
      "SELECT apelido, pontos FROM resultados WHERE sala = $1 ORDER BY posicao", [codigo]
    );
    assert.deepEqual(rows, fim.placar.map((p) => ({ apelido: p.apelido, pontos: p.pontos })));
    ana.enviar({ tipo: "avaliar", nota: 4 });
    await ana.esperar("avaliacao-recebida");

    // Depois do fim, nada reabre: nem resposta atrasada, nem "próxima".
    // A sala voltou para a espera — a próxima partida começa do zero.
    bia.enviar({ tipo: "responder", alternativaId: segunda.alternativas[0].id });
    assert.equal((await bia.esperar("erro")).codigo, "nao-ha-pergunta-aberta");
    host.enviar({ tipo: "proxima" });
    assert.equal((await host.esperar("erro")).codigo, "nao-comecou");
    await assert.rejects(ana.esperar("pergunta", 300));
  });

  it("no resultado: termina com o placar daquela pergunta", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const p = await ana.esperar("pergunta");
    ana.enviar({ tipo: "responder", alternativaId: p.alternativas.find((a) => a.texto === "Brasília").id });
    const resultado = await host.esperar("resultado");

    host.enviar({ tipo: "encerrar-partida" });
    const fim = await ana.esperar("fim");
    assert.deepEqual(fim.placar, resultado.placar);
    assert.ok(fim.placar[0].pontos > 0);
  });

  it("só o apresentador encerra, e só com a partida andando", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "encerrar-partida" });
    assert.equal((await host.esperar("erro")).codigo, "nao-comecou");

    ana.enviar({ tipo: "encerrar-partida" });
    assert.equal((await ana.esperar("erro")).codigo, "nao-autorizado");
  });
});

// ============================================================
// Depois do fim, a sala volta para a espera
//
// A partida acaba, a sala não: quem chega depois cai na sala de
// espera, e quem apresenta começa outra com quem ficou.
// ============================================================

describe("depois do fim, a sala volta para a espera", () => {
  it("quem chega depois do fim cai na espera, e a sala joga de novo, com resultado próprio", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    await jogarAteOFim(host, [ana]);

    const { dados } = await cliente.get(`/api/salas/${codigo}`);
    assert.equal(dados.sala.fase, "aguardando");

    // Chegou depois do fim: sala de espera, nada de pergunta.
    const bia = await entrarJogador(codigo, "Bia");
    await assert.rejects(bia.esperar("pergunta", 300));

    // Quem apresenta chama todo mundo do pódio para a sala de espera.
    host.enviar({ tipo: "nova-partida" });
    await ana.esperar("sala-de-espera");
    await bia.esperar("sala-de-espera");

    // E joga de novo, as duas, do zero.
    const fim = await jogarAteOFim(host, [ana, bia]);
    assert.deepEqual(fim.placar.map((p) => p.apelido).sort(), ["Ana", "Bia"]);

    // A segunda partida tem resultado próprio: a primeira continua lá.
    const { rows } = await pool.query(
      "SELECT sala, apelido FROM resultados WHERE sala LIKE $1 ORDER BY sala, apelido", [`${codigo}%`]
    );
    assert.deepEqual(rows, [
      { sala: codigo, apelido: "Ana" },
      { sala: `${codigo}-2`, apelido: "Ana" },
      { sala: `${codigo}-2`, apelido: "Bia" }
    ]);

    // As estrelas avaliam a partida que acabou de terminar.
    bia.enviar({ tipo: "avaliar", nota: 5 });
    await bia.esperar("avaliacao-recebida");
    const { rows: notas } = await pool.query("SELECT sala FROM avaliacoes WHERE jogador_id = $1", [bia.id]);
    assert.deepEqual(notas, [{ sala: `${codigo}-2` }]);
  });

  it("nova partida só quando a anterior acabou", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");
    host.enviar({ tipo: "comecar" });
    await ana.esperar("pergunta");

    host.enviar({ tipo: "nova-partida" });
    assert.equal((await host.esperar("erro")).codigo, "partida-andando");
  });
});

// ============================================================
// Quem chega com a partida andando
//
// No meio de uma pergunta, assiste a ela (o cronômetro dos outros já
// corria) e joga a partir da próxima. No resultado, vê o resultado e
// joga a seguinte.
// ============================================================

describe("quem chega com a partida andando", () => {
  it("no meio da pergunta: assiste a ela, não conta em “todos responderam”, e joga a próxima", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const primeira = await ana.esperar("pergunta");

    const bia = await entrarJogador(codigo, "Bia");
    const vista = await bia.esperar("pergunta");
    assert.equal(vista.indice, 0);
    assert.equal(vista.espectador, true);

    bia.enviar({ tipo: "responder", alternativaId: vista.alternativas[0].id });
    assert.equal((await bia.esperar("erro")).codigo, "espectador");

    // Recarregar não a transforma em jogadora desta pergunta.
    await bia.fechar();
    const volta = await abrir();
    volta.enviar({ tipo: "entrar", codigo, apelido: "Bia", jogadorId: bia.id });
    await volta.esperar("bem-vindo");
    assert.equal((await volta.esperar("pergunta")).espectador, true);

    // Só a Ana pode responder: com a resposta dela, a pergunta fecha.
    ana.enviar({ tipo: "responder", alternativaId: primeira.alternativas[0].id });
    const respondeu = await host.esperar("respondeu");
    assert.deepEqual({ quantos: respondeu.quantos, total: respondeu.total }, { quantos: 1, total: 1 });
    await host.esperar("resultado");
    await volta.esperar("resultado");

    // A próxima é dela.
    host.enviar({ tipo: "proxima" });
    const segunda = await volta.esperar("pergunta");
    assert.equal(segunda.indice, 1);
    assert.ok(!segunda.espectador);
    volta.enviar({ tipo: "responder", alternativaId: segunda.alternativas[0].id });
    await volta.esperar("resposta-recebida");
  });

  it("no resultado: vê o resultado como quem assistiu, e joga a próxima", async () => {
    const { codigo, host } = await prepararPartida();
    const ana = await entrarJogador(codigo, "Ana");

    host.enviar({ tipo: "comecar" });
    const p = await ana.esperar("pergunta");
    ana.enviar({ tipo: "responder", alternativaId: p.alternativas[0].id });
    await host.esperar("resultado");

    const caio = await entrarJogador(codigo, "Caio");
    const resultado = await caio.esperar("resultado");
    assert.equal(resultado.assistiu, true);
    assert.ok(resultado.placar.some((j) => j.apelido === "Caio" && j.pontos === 0));

    host.enviar({ tipo: "proxima" });
    const segunda = await caio.esperar("pergunta");
    caio.enviar({ tipo: "responder", alternativaId: segunda.alternativas[0].id });
    await caio.esperar("resposta-recebida");
  });
});
