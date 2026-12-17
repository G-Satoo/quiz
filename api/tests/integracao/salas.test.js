// ============================================================
// Testes da sala ao vivo (HTTP + WebSocket)
//
// Rode com:
//   docker compose --profile teste up -d db-teste redis-teste
//   npm run test:integracao
// ============================================================

import "../ajuda/ambiente-teste.js";

import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { prepararBanco, limpar, encerrarConexoes } from "../ajuda/banco.js";
import { MIN_PERGUNTAS } from "../../src/util/validacao.js";
import { pool } from "../../db/pool.js";
import { criarCliente, subirServidor } from "../ajuda/servidor.js";
import { conectar } from "../ajuda/cliente-ws.js";
import { redis } from "../../src/redis.js";

let servidor;
let cliente;
let baseWs;

/** Conexões abertas em cada teste, para fechar todas no fim. */
let abertas = [];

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

// Fechar as conexões entre os testes não é higiene opcional: uma
// conexão viva de um teste anterior continua recebendo broadcast e
// faria o teste seguinte contar gente a mais.
afterEach(async () => {
  for (const conexao of abertas) await conexao.fechar().catch(() => {});
  abertas = [];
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

/** Abre uma conexão e registra para fechar no fim. */
async function abrir(opcoes) {
  const conexao = await conectar(baseWs, opcoes);
  abertas.push(conexao);
  return conexao;
}

/** Cria quiz com uma pergunta e abre uma sala para ele. */
/** Pede aprovação ao provedor falso de IA, que aprova sem marcador. */
async function publicar(quizId) {
  const { dados } = await cliente.post(`/api/quizzes/${quizId}/publicar`);
  assert.equal(dados?.quiz?.situacao, "publicado", JSON.stringify(dados));
}

// O quiz de criarSala é rascunho: a sala dele é privada, e sala
// privada sempre tem senha (pelo lobby ou pelo código).
const SENHA_SALA = "senha-da-sala";

async function criarSala() {
  const { dados: criado } = await cliente.post("/api/quizzes", {
    titulo: "Geografia",
    // O mínimo exigido. A sala aqui não chega a jogar, então as
    // perguntas podem ser todas iguais.
    perguntas: Array.from({ length: MIN_PERGUNTAS }, (_, i) => ({
      enunciado: `Capital do Brasil? (${i + 1})`,
      segundos: 20,
      alternativas: [
        { texto: "Brasília", correta: true },
        { texto: "São Paulo", correta: false }
      ]
    }))
  });

  // Só apresentar: os testes daqui contam a lista sem quem apresenta.
  const { dados } = await cliente.post("/api/salas", { quiz_id: criado.quiz.id, senha: SENHA_SALA, apresentador_joga: false });
  return { ...dados.sala, quizId: criado.quiz.id, cookie: cliente.cookieAtual, senha: SENHA_SALA };
}

describe("POST /api/salas", () => {
  it("abre uma sala e devolve o código", async () => {
    const sala = await criarSala();

    assert.match(sala.codigo, /^[2-9A-HJ-NP-Z]{6}$/);
    assert.equal(sala.fase, "aguardando");
    assert.equal(sala.titulo, "Geografia");
  });

  it("recusa abrir sala de quiz que não existe", async () => {
    const resposta = await cliente.post("/api/salas", { quiz_id: 999999 });
    assert.equal(resposta.status, 404);
  });

  it("abre sala de quiz publicado de outra pessoa", async () => {
    // Apresentar não muda o quiz: lê as perguntas e conta uma
    // abertura. Com o catálogo público, exigir posse aqui
    // deixaria a maior parte da vitrine com um botão que só dá
    // erro. O que muda conteúdo continua trancado no dono.
    const sala = await criarSala();
    await publicar(sala.quizId);

    cliente.esquecerCookie();
    await cliente.post("/api/usuarios", {
      nome: "Outro",
      email: "outro@exemplo.com",
      senha: "uma-senha-boa"
    });

    const resposta = await cliente.post("/api/salas", { quiz_id: sala.quizId });
    assert.equal(resposta.status, 201);
  });

  it("recusa abrir sala de quiz antigo, abaixo do mínimo", async () => {
    // Salvar já exige o mínimo; isto protege quiz de antes da
    // regra. Simula um com uma pergunta a menos direto no banco.
    const sala = await criarSala();

    await pool.query(
      `UPDATE perguntas SET ativa = FALSE
        WHERE id = (SELECT id FROM perguntas WHERE quiz_id = $1 ORDER BY ordem LIMIT 1)`,
      [sala.quizId]
    );

    const resposta = await cliente.post("/api/salas", { quiz_id: sala.quizId });

    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, new RegExp(`pelo menos ${MIN_PERGUNTAS}`));
  });

  it("sem conta, não abre sala de rascunho: só de quiz do catálogo", async () => {
    // Rascunho é de uma conta; quem não tem conta apresenta o catálogo.
    const sala = await criarSala();

    cliente.esquecerCookie();
    const resposta = await cliente.post("/api/salas", { quiz_id: sala.quizId, apelido: "Visitante", senha: SENHA_SALA });

    assert.equal(resposta.status, 404);
  });

  it("guarda a sala no Redis com prazo de validade", async () => {
    // Ninguém "fecha" uma sala — as pessoas fecham a aba. Sem
    // prazo, o Redis acumularia salas mortas para sempre.
    const sala = await criarSala();

    const prazo = await redis.ttl(`sala:${sala.codigo}`);
    assert.ok(prazo > 0, `a sala deveria ter prazo, veio ${prazo}`);
  });
});

describe("GET /api/salas/:codigo", () => {
  it("encontra a sala e aceita código em minúsculas", async () => {
    // Gente digita como quer; recusar por causa disso é mesquinho.
    const sala = await criarSala();

    const resposta = await cliente.get(`/api/salas/${sala.codigo.toLowerCase()}`);

    assert.equal(resposta.status, 200);
    assert.equal(resposta.dados.sala.codigo, sala.codigo);
  });

  it("responde 404 para sala que não existe", async () => {
    const resposta = await cliente.get("/api/salas/ZZZZZZ");
    assert.equal(resposta.status, 404);
  });

  it("responde 400 para código malformado", async () => {
    const resposta = await cliente.get("/api/salas/abc");
    assert.equal(resposta.status, 400);
  });
});

describe("WebSocket: entrar na sala", () => {
  it("o apresentador assume a sala com o cookie de sessão", async () => {
    const sala = await criarSala();

    const host = await abrir({ cookie: sala.cookie });
    host.enviar({ tipo: "apresentar", codigo: sala.codigo });

    const bemVindo = await host.esperar("bem-vindo");

    assert.equal(bemVindo.papel, "apresentador");
    assert.equal(bemVindo.sala.codigo, sala.codigo);
    assert.deepEqual(bemVindo.jogadores, []);
  });

  it("recusa quem tenta apresentar sem ser o dono", async () => {
    const sala = await criarSala();

    // Sem cookie nenhum: é um desconhecido.
    const intruso = await abrir();
    intruso.enviar({ tipo: "apresentar", codigo: sala.codigo });

    const erro = await intruso.esperar("erro");
    assert.equal(erro.codigo, "nao-autorizado");
  });

  it("o jogador entra só com código e apelido, sem conta", async () => {
    const sala = await criarSala();

    const jogador = await abrir();
    jogador.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido: "Ana" });

    const bemVindo = await jogador.esperar("bem-vindo");

    assert.equal(bemVindo.papel, "jogador");
    assert.equal(bemVindo.voce.apelido, "Ana");
    assert.ok(bemVindo.voce.id, "o jogador precisa receber um id");
  });

  it("recusa entrar em sala que não existe", async () => {
    const jogador = await abrir();
    jogador.enviar({ tipo: "entrar", codigo: "ZZZZZZ", apelido: "Ana" });

    const erro = await jogador.esperar("erro");
    assert.equal(erro.codigo, "sala-inexistente");
  });

  it("recusa apelido repetido na mesma sala", async () => {
    // Duas "Ana" no placar não dizem a ninguém quem ganhou.
    const sala = await criarSala();

    const primeira = await abrir();
    primeira.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido: "Ana" });
    await primeira.esperar("bem-vindo");

    const segunda = await abrir();
    segunda.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido: "ana" });

    const erro = await segunda.esperar("erro");
    assert.equal(erro.codigo, "apelido-em-uso");
  });

  it("recusa apelido curto demais", async () => {
    const sala = await criarSala();

    const jogador = await abrir();
    jogador.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido: "A" });

    const erro = await jogador.esperar("erro");
    assert.equal(erro.codigo, "apelido-invalido");
  });

  it("fecha a conexão com código 1008 quando recusa", async () => {
    // Fechar explicando o motivo é a diferença entre o cliente
    // mostrar "sala não encontrada" e só mostrar "desconectado".
    const jogador = await abrir();
    jogador.enviar({ tipo: "entrar", codigo: "ZZZZZZ", apelido: "Ana" });

    const fechamento = await jogador.esperarFechar();
    assert.equal(fechamento.codigo, 1008);
  });

  it("recusa mensagem que não é JSON", async () => {
    const jogador = await abrir();
    jogador.socket.send("isso não é json");

    const erro = await jogador.esperar("erro");
    assert.equal(erro.codigo, "json-invalido");
  });
});

describe("WebSocket: a lista de jogadores ao vivo", () => {
  it("avisa o apresentador quando alguém entra", async () => {
    // É a prova de que o tempo real funciona: o apresentador não
    // pediu nada, e a informação chegou nele.
    const sala = await criarSala();

    const host = await abrir({ cookie: sala.cookie });
    host.enviar({ tipo: "apresentar", codigo: sala.codigo });
    await host.esperar("bem-vindo");

    const jogador = await abrir();
    jogador.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido: "Ana" });

    const lista = await host.esperar("jogadores");

    assert.equal(lista.jogadores.length, 1);
    assert.equal(lista.jogadores[0].apelido, "Ana");
  });

  it("todos recebem a lista completa, em ordem", async () => {
    // Mandamos a lista inteira, não "fulano entrou": assim quem
    // perdeu uma mensagem no meio se corrige sozinho.
    const sala = await criarSala();

    for (const apelido of ["Carlos", "Ana", "Beatriz"]) {
      const jogador = await abrir();
      jogador.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido });
      await jogador.esperar("bem-vindo");
    }

    const ultimo = abertas[abertas.length - 1];
    const lista = await ultimo.esperar("jogadores");

    assert.deepEqual(
      lista.jogadores.map((j) => j.apelido),
      ["Ana", "Beatriz", "Carlos"]
    );
  });

  it("tira o jogador da lista quando ele fecha a aba", async () => {
    const sala = await criarSala();

    const host = await abrir({ cookie: sala.cookie });
    host.enviar({ tipo: "apresentar", codigo: sala.codigo });
    await host.esperar("bem-vindo");

    const jogador = await abrir();
    jogador.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido: "Ana" });
    await host.esperar("jogadores");

    await jogador.fechar();

    const lista = await host.esperar("jogadores");
    assert.deepEqual(lista.jogadores, []);
  });

  it("não derruba a sala quando o apresentador cai", async () => {
    // Antes, qualquer queda da conexão dele encerrava a sala na
    // hora — e isso tornava o sistema frágil de um jeito difícil
    // de diagnosticar: um restart do servidor em desenvolvimento
    // derrubava todo mundo, ou pior, congelava a tela dele sem
    // aviso enquanto a sala seguia viva.
    const sala = await criarSala();

    const host = await abrir({ cookie: sala.cookie });
    host.enviar({ tipo: "apresentar", codigo: sala.codigo });
    await host.esperar("bem-vindo");

    const jogador = await abrir();
    jogador.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido: "Ana" });
    await jogador.esperar("bem-vindo");

    await host.fechar();

    // A sala continua de pé, esperando ele voltar.
    assert.equal(await redis.exists(`sala:${sala.codigo}`), 1);

    const resposta = await cliente.get(`/api/salas/${sala.codigo}`);
    assert.equal(resposta.status, 200);
  });

  it("o apresentador reassume a sala ao reconectar", async () => {
    const sala = await criarSala();

    const host = await abrir({ cookie: sala.cookie });
    host.enviar({ tipo: "apresentar", codigo: sala.codigo });
    await host.esperar("bem-vindo");

    const jogador = await abrir();
    jogador.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido: "Ana" });
    await jogador.esperar("bem-vindo");

    await host.fechar();

    // Volta — como faria o navegador reconectando sozinho.
    const voltou = await abrir({ cookie: sala.cookie });
    voltou.enviar({ tipo: "apresentar", codigo: sala.codigo });

    const bemVindo = await voltou.esperar("bem-vindo");

    // E recebe o estado atual: quem ainda está na sala.
    assert.deepEqual(bemVindo.jogadores.map((j) => j.apelido), ["Ana"]);
  });

  it("o jogador retoma o lugar com o id anterior", async () => {
    // Sem isto, reconectar seria recusado por "apelido em uso" —
    // pelo próprio jogador que acabou de cair.
    const sala = await criarSala();

    const jogador = await abrir();
    jogador.enviar({ tipo: "entrar", codigo: sala.codigo, senha: sala.senha, apelido: "Ana" });
    const primeiro = await jogador.esperar("bem-vindo");

    await jogador.fechar();

    const voltou = await abrir();
    voltou.enviar({
      tipo: "entrar",
      codigo: sala.codigo,
      senha: sala.senha,
      apelido: "Ana",
      jogadorId: primeiro.voce.id
    });

    const segundo = await voltou.esperar("bem-vindo");

    assert.equal(segundo.voce.id, primeiro.voce.id);
    assert.equal(segundo.voce.retomou, true);
  });
});

describe("WebSocket: segurança do handshake", () => {
  it("recusa conexão vinda de outra origem", async () => {
    // O navegador NÃO aplica a política de mesma origem a
    // WebSocket. Sem esta checagem, qualquer site conseguiria
    // abrir uma conexão autenticada com o cookie da pessoa.
    await assert.rejects(
      conectar(baseWs, { origem: "http://site-malicioso.com" }),
      /socket hang up|ECONNRESET|Unexpected server response/
    );
  });
});

describe("sala de rascunho", () => {
  it("o dono abre sala privada do próprio rascunho, sem contar acesso", async () => {
    // É o jeito de testar com os amigos antes de pedir aprovação.
    // Só não conta acesso: senão cem salas vazias fariam o quiz
    // estrear no catálogo já entre os mais acessados.
    const sala = await criarSala();
    assert.match(sala.codigo, /^[2-9A-HJ-NP-Z]{6}$/);

    const { rows } = await pool.query("SELECT partidas FROM quizzes WHERE id = $1", [sala.quizId]);
    assert.equal(rows[0].partidas, 0);
  });

  it("ninguém mais abre sala do rascunho de outra pessoa", async () => {
    const sala = await criarSala();

    cliente.esquecerCookie();
    await cliente.post("/api/usuarios", {
      nome: "Outra",
      email: "outra@exemplo.com",
      senha: "uma-senha-boa"
    });

    const resposta = await cliente.post("/api/salas", { quiz_id: sala.quizId });
    assert.equal(resposta.status, 404);
  });
});

describe("partida montada pelo apresentador", () => {
  it("abre sala escolhendo quantas perguntas e quantos segundos", async () => {
    const sala = await criarSala();

    const resposta = await cliente.post("/api/salas", {
      quiz_id: sala.quizId,
      quantidade: MIN_PERGUNTAS,
      segundos: 15,
      senha: SENHA_SALA
    });

    assert.equal(resposta.status, 201);
    assert.equal(resposta.dados.sala.perguntas, MIN_PERGUNTAS);
    assert.equal(resposta.dados.sala.segundos, 15);
  });

  it("recusa mais perguntas do que o quiz tem, ou menos que o mínimo", async () => {
    const sala = await criarSala(); // o quiz tem exatamente o mínimo

    for (const quantidade of [MIN_PERGUNTAS + 1, MIN_PERGUNTAS - 1, 10.5, "dez"]) {
      const resposta = await cliente.post("/api/salas", { quiz_id: sala.quizId, quantidade });
      assert.equal(resposta.status, 400, `quantidade ${quantidade}`);
    }
  });

  it("recusa tempo por pergunta fora dos limites", async () => {
    const sala = await criarSala();

    for (const segundos of [9, 301, 12.5]) {
      const resposta = await cliente.post("/api/salas", { quiz_id: sala.quizId, segundos });
      assert.equal(resposta.status, 400, `segundos ${segundos}`);
    }
  });

  it("pedido recusado não conta acesso: só conta a sala que abriu", async () => {
    const { resposta, quizId } = await salaComAcesso({ segundos: 5 });
    assert.equal(resposta.status, 400);

    const { rows } = await pool.query("SELECT partidas FROM quizzes WHERE id = $1", [quizId]);
    assert.equal(rows[0].partidas, 0);
  });
});

// ============================================================
// Lobby: as salas abertas, para achar uma sem o código
//
// O código continua entrando direto. O lobby lista todas as salas
// e diz quem pode entrar: pública (um clique) ou privada, com
// senha.
// ============================================================

/** Quiz do apresentador, publicado ou não, e uma sala com o acesso pedido. */
async function salaComAcesso(acesso, { publicado = true } = {}) {
  const { dados: criado } = await cliente.post("/api/quizzes", {
    titulo: "Capitais",
    perguntas: Array.from({ length: MIN_PERGUNTAS }, (_, i) => ({
      enunciado: `Capital número ${i + 1}?`,
      segundos: 20,
      alternativas: [
        { texto: "Brasília", correta: true },
        { texto: "São Paulo", correta: false }
      ]
    }))
  });
  if (publicado) await publicar(criado.quiz.id);
  const resposta = await cliente.post("/api/salas", { quiz_id: criado.quiz.id, apresentador_joga: false, ...acesso });
  return { resposta, sala: resposta.dados?.sala, quizId: criado.quiz.id };
}

/** O lobby visto por quem não tem conta. */
async function lobby() {
  const visitante = criarCliente(cliente.base ?? `http://127.0.0.1:${servidor.address().port}`);
  const { status, dados } = await visitante.get("/api/salas");
  assert.equal(status, 200);
  return { salas: dados.salas, visitante };
}

describe("lobby: GET /api/salas", () => {
  it("lista a sala pública com o código, o quiz e quem apresenta", async () => {
    const { sala, quizId } = await salaComAcesso({ publica: true });
    assert.equal(sala.publica, true);
    assert.equal(sala.temSenha, false);

    const { salas } = await lobby();
    assert.equal(salas.length, 1);
    assert.equal(salas[0].codigo, sala.codigo);
    assert.equal(salas[0].titulo, "Capitais");
    assert.equal(salas[0].quizId, quizId);
    assert.equal(salas[0].apresentador, "Apresentador");
    assert.equal(salas[0].publica, true);
    assert.equal(salas[0].temSenha, false);
    assert.equal(salas[0].jogadores, 0);
    assert.equal(salas[0].fase, "aguardando");
    assert.equal(salas[0].sua, false);
  });

  it("sala privada aparece com cadeado e com senha, mas sem o código", async () => {
    await salaComAcesso({ publica: false, senha: "turma3b" });

    const { salas } = await lobby();
    assert.equal(salas.length, 1);
    assert.equal(salas[0].publica, false);
    assert.equal(salas[0].temSenha, true);
    assert.equal(salas[0].codigo, null, "de sala privada, o código não sai no lobby");
  });

  it("sem dizer, a sala de quiz do catálogo abre pública", async () => {
    const { sala } = await salaComAcesso({});
    assert.equal(sala.publica, true);
  });

  it("toda sala privada tem senha: sem ela, não abre", async () => {
    const semSenha = await salaComAcesso({ publica: false });
    assert.equal(semSenha.resposta.status, 400);
    assert.match(semSenha.resposta.dados.erro, /precisa de senha/);

    const rascunhoSemSenha = await salaComAcesso({}, { publicado: false });
    assert.equal(rascunhoSemSenha.resposta.status, 400);
  });

  it("quiz fora do catálogo: só sala privada, e o lobby não mostra o título", async () => {
    const publica = await salaComAcesso({ publica: true }, { publicado: false });
    assert.equal(publica.resposta.status, 400);
    assert.match(publica.resposta.dados.erro, /só abre sala privada/);

    await salaComAcesso({ publica: false, senha: "ensaio" }, { publicado: false });
    const { salas } = await lobby();
    assert.equal(salas.length, 1);
    assert.equal(salas[0].titulo, null);
    assert.equal(salas[0].quizId, null);
    assert.equal(salas[0].categoria, null);
  });

  it("recusa senha em sala pública e senha curta demais", async () => {
    const comSenha = await salaComAcesso({ publica: true, senha: "1234" });
    assert.equal(comSenha.resposta.status, 400);
    const curta = await salaComAcesso({ publica: false, senha: "123" });
    assert.equal(curta.resposta.status, 400);
  });

  it("a senha fica guardada só como hash", async () => {
    const { sala } = await salaComAcesso({ publica: false, senha: "turma3b" });
    const guardada = await redis.hget(`sala:${sala.codigo}`, "senha_hash");
    assert.match(guardada, /^scrypt\$/);
    assert.ok(!guardada.includes("turma3b"));
  });

  it("mostra quantos entraram e em que pergunta a partida está", async () => {
    const { sala } = await salaComAcesso({ publica: true });
    const host = await abrir({ cookie: cliente.cookieAtual });
    host.enviar({ tipo: "apresentar", codigo: sala.codigo });
    await host.esperar("bem-vindo");

    const ana = await abrir();
    ana.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana" });
    await ana.esperar("bem-vindo");
    assert.equal((await lobby()).salas[0].jogadores, 1);

    host.enviar({ tipo: "comecar" });
    await ana.esperar("pergunta");
    const [jogando] = (await lobby()).salas;
    assert.equal(jogando.fase, "pergunta");
    assert.equal(jogando.pergunta, 1);
    assert.equal(jogando.totalPerguntas, MIN_PERGUNTAS);
  });

  it("quem apresenta vê a própria sala marcada; nome anônimo não aparece", async () => {
    await salaComAcesso({ publica: true });
    const meu = await cliente.get("/api/salas");
    assert.equal(meu.dados.salas[0].sua, true);

    await pool.query("UPDATE usuarios SET anonimo = TRUE WHERE email = 'dono@exemplo.com'");
    const { salas } = await lobby();
    assert.equal(salas[0].apresentador, null);
  });

  it("sala cujo apresentador saiu e sala encerrada somem do lobby", async () => {
    const { sala } = await salaComAcesso({ publica: true });
    const host = await abrir({ cookie: cliente.cookieAtual });
    host.enviar({ tipo: "apresentar", codigo: sala.codigo });
    await host.esperar("bem-vindo");
    assert.equal((await lobby()).salas.length, 1);

    await host.fechar();
    // A queda marca a ausência em segundo plano.
    for (let i = 0; i < 50 && (await lobby()).salas.length > 0; i++) {
      await new Promise((resolver) => setTimeout(resolver, 20));
    }
    assert.equal((await lobby()).salas.length, 0);

    // Encerrada de vez, sai também do índice do lobby.
    const { encerrar } = await import("../../src/tempo-real/salas.js");
    await encerrar(sala.codigo);
    assert.equal(await redis.hlen("salas:lobby"), 0);
  });
});

describe("lobby: POST /api/salas/lobby/:id/entrar", () => {
  it("pública: devolve o código direto", async () => {
    const { sala } = await salaComAcesso({ publica: true });
    const { salas, visitante } = await lobby();
    const { status, dados } = await visitante.post(`/api/salas/lobby/${salas[0].id}/entrar`, {});
    assert.equal(status, 200);
    assert.equal(dados.codigo, sala.codigo);
  });

  it("privada: só com a senha certa", async () => {
    const { sala } = await salaComAcesso({ publica: false, senha: "turma3b" });
    const { salas, visitante } = await lobby();
    const caminho = `/api/salas/lobby/${salas[0].id}/entrar`;

    const errada = await visitante.post(caminho, { senha: "outra" });
    assert.equal(errada.status, 403);
    assert.equal(errada.dados.erro, "Senha incorreta");
    assert.equal(errada.dados.codigo, undefined);

    const vazia = await visitante.post(caminho, {});
    assert.equal(vazia.status, 403);

    const certa = await visitante.post(caminho, { senha: " turma3b " });
    assert.equal(certa.status, 200);
    assert.equal(certa.dados.codigo, sala.codigo);
  });

  it("id que não existe, ou que não é um id", async () => {
    const { visitante } = await lobby();
    assert.equal((await visitante.post("/api/salas/lobby/00000000-0000-0000-0000-000000000000/entrar", {})).status, 404);
    assert.equal((await visitante.post("/api/salas/lobby/ABC123/entrar", {})).status, 404);
  });

});

describe("sala privada pelo código: também pede a senha", () => {
  it("a sala diz que é privada, e a senha confere pelo código", async () => {
    const { sala } = await salaComAcesso({ publica: false, senha: "turma3b" });
    const { visitante } = await lobby();

    const { dados } = await visitante.get(`/api/salas/${sala.codigo}`);
    assert.equal(dados.sala.privada, true);

    assert.equal((await visitante.post(`/api/salas/${sala.codigo}/senha`, { senha: "outra" })).status, 403);
    assert.equal((await visitante.post(`/api/salas/${sala.codigo}/senha`, { senha: "turma3b" })).status, 200);
  });

  it("entrar pelo código sem a senha, ou com a errada, é recusado; com a certa, entra", async () => {
    const { sala } = await salaComAcesso({ publica: false, senha: "turma3b" });

    const sem = await abrir();
    sem.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana" });
    assert.equal((await sem.esperar("erro")).codigo, "senha-necessaria");

    const errada = await abrir();
    errada.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana", senha: "outra" });
    assert.equal((await errada.esperar("erro")).codigo, "senha-incorreta");

    const certa = await abrir();
    certa.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana", senha: "turma3b" });
    assert.equal((await certa.esperar("bem-vindo")).sala.codigo, sala.codigo);
  });

  it("quem já está na sala e cai volta sem digitar de novo", async () => {
    const { sala } = await salaComAcesso({ publica: false, senha: "turma3b" });
    const host = await abrir({ cookie: cliente.cookieAtual });
    host.enviar({ tipo: "apresentar", codigo: sala.codigo });
    await host.esperar("bem-vindo");

    const ana = await abrir();
    ana.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana", senha: "turma3b" });
    const { voce } = await ana.esperar("bem-vindo");
    host.enviar({ tipo: "comecar" });
    await ana.esperar("pergunta");

    await ana.fechar();
    const volta = await abrir();
    volta.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana", jogadorId: voce.id });
    assert.equal((await volta.esperar("bem-vindo")).voce.retomou, true);
  });

  it("senha errada demais, do mesmo lugar, trava as tentativas", async () => {
    const { sala } = await salaComAcesso({ publica: false, senha: "turma3b" });
    for (let i = 0; i < 10; i++) {
      const tentativa = await abrir();
      tentativa.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: `T${i}x`, senha: `errada${i}` });
      assert.equal((await tentativa.esperar("erro")).codigo, "senha-incorreta");
    }
    const mais = await abrir();
    mais.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Mais", senha: "turma3b" });
    assert.equal((await mais.esperar("erro")).codigo, "muitas-tentativas");
  });
});

describe("lotação da sala", () => {
  it("o lobby mostra quantos cabem; cheia, recusa quem chega e guarda o lugar de quem caiu", async () => {
    const { sala } = await salaComAcesso({ publica: true, limite: 2 });
    assert.equal(sala.limite, 2);

    const ana = await abrir();
    ana.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana" });
    const bemVindo = await ana.esperar("bem-vindo");
    const bia = await abrir();
    bia.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Bia" });
    await bia.esperar("bem-vindo");

    const { salas } = await lobby();
    assert.deepEqual({ jogadores: salas[0].jogadores, limite: salas[0].limite }, { jogadores: 2, limite: 2 });

    const caio = await abrir();
    caio.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Caio" });
    assert.equal((await caio.esperar("erro")).codigo, "sala-cheia");

    // A Ana cai e volta (com o id dela): o lugar é dela, cheia ou não.
    // Na espera, quem cai sai da lista — e o lugar volta a ficar livre
    // para ela mesma, que retoma.
    await ana.fechar();
    const volta = await abrir();
    volta.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana", jogadorId: bemVindo.voce.id });
    assert.equal((await volta.esperar("bem-vindo")).voce.retomou, true);
  });

  it("sem limite, cabe o máximo do site; limite fora da faixa é recusado", async () => {
    const { sala } = await salaComAcesso({ publica: true });
    assert.equal(sala.limite, 200);

    const pouco = await salaComAcesso({ publica: true, limite: 1 });
    assert.equal(pouco.resposta.status, 400);
    assert.match(pouco.resposta.dados.erro, /de 2 a 200/);
    const muito = await salaComAcesso({ publica: true, limite: 500 });
    assert.equal(muito.resposta.status, 400);
  });

  it("partida andando e sala cheia: quem caiu volta para o próprio lugar", async () => {
    const { sala } = await salaComAcesso({ publica: true, limite: 2 });
    const host = await abrir({ cookie: cliente.cookieAtual });
    host.enviar({ tipo: "apresentar", codigo: sala.codigo });
    await host.esperar("bem-vindo");

    const ana = await abrir();
    ana.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana" });
    const { voce } = await ana.esperar("bem-vindo");
    const bia = await abrir();
    bia.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Bia" });
    await bia.esperar("bem-vindo");

    host.enviar({ tipo: "comecar" });
    await ana.esperar("pergunta");

    // Durante a partida, quem cai continua na lista: a sala segue cheia.
    await ana.fechar();
    const volta = await abrir();
    volta.enviar({ tipo: "entrar", codigo: sala.codigo, apelido: "Ana", jogadorId: voce.id });
    assert.equal((await volta.esperar("bem-vindo")).voce.retomou, true);
    await volta.esperar("pergunta");
  });
});

// ============================================================
// Abrir sala sem conta
//
// Quem só quer juntar os amigos não precisa se cadastrar: abre a
// sala com um apelido e recebe a CHAVE dela, que identifica a tela
// de apresentar (no WebSocket e ao configurar a sala).
// ============================================================

describe("abrir sala sem conta", () => {
  it("abre com um apelido, apresenta pela chave e configura pela chave", async () => {
    const { quizId } = await salaComAcesso({ publica: true });
    cliente.esquecerCookie();

    const semApelido = await cliente.post("/api/salas", { quiz_id: quizId });
    assert.equal(semApelido.status, 400);

    const { status, dados } = await cliente.post("/api/salas", { quiz_id: quizId, apelido: "Visitante" });
    assert.equal(status, 201);
    assert.ok(dados.chave, "quem abre recebe a chave");
    const codigo = dados.sala.codigo;

    // Sem a chave certa, a tela não assume a sala.
    const intrusa = await abrir();
    intrusa.enviar({ tipo: "apresentar", codigo, chave: "chave-inventada" });
    assert.equal((await intrusa.esperar("erro")).codigo, "nao-autorizado");

    // Com a chave, assume — e joga com o apelido que escolheu.
    const telao = await abrir();
    telao.enviar({ tipo: "apresentar", codigo, chave: dados.chave });
    const bemVindo = await telao.esperar("bem-vindo");
    assert.deepEqual(bemVindo.jogadores.map((j) => j.apelido), ["Visitante"]);
    assert.equal(bemVindo.jogadores[0].usuarioId, undefined, "sem conta, sem perfil");

    // O lobby não mostra o nome de quem apresenta sem conta.
    const { salas: noLobby } = await lobby();
    assert.equal(noLobby.find((s) => s.codigo === codigo).apresentador, null);

    // Configurar: sem a chave, não; com ela, no cabeçalho, sim.
    assert.equal((await cliente.patch(`/api/salas/${codigo}`, { limite: 5 })).status, 401);
    const errada = await cliente.patch(`/api/salas/${codigo}`, { limite: 5 }, { "X-Chave-Sala": "outra" });
    assert.equal(errada.status, 403);
    const certa = await cliente.patch(`/api/salas/${codigo}`, { limite: 5 }, { "X-Chave-Sala": dados.chave });
    assert.equal(certa.status, 200);
    assert.equal(certa.dados.sala.limite, 5);
  });
});
