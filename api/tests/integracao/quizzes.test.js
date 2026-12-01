// ============================================================
// Testes das rotas de quizzes
//
// Rode com:
//   docker compose --profile teste up -d db-teste redis-teste
//   npm run test:integracao
// ============================================================

import "../ajuda/ambiente-teste.js"; // precisa vir primeiro — ver o arquivo

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { prepararBanco, limpar, encerrarConexoes } from "../ajuda/banco.js";
import { MIN_PERGUNTAS, MAX_PERGUNTAS } from "../../src/util/validacao.js";
import { analisarComIA, carregarParaModeracao, LIMITE_DENUNCIAS } from "../../src/servicos/moderacao.js";
import { subirServidor } from "../ajuda/servidor.js";
import { pool } from "../../db/pool.js";

let servidor;
let cliente;
let base;

before(async () => {
  await prepararBanco();
  ({ servidor, cliente, base } = await subirServidor());
});

beforeEach(async () => {
  await limpar();
  await cliente.post("/api/usuarios", {
    nome: "Apresentador",
    email: "dono@exemplo.com",
    senha: "uma-senha-boa"
  });
});

after(async () => {
  servidor.close();
  await encerrarConexoes();
});

/** Uma pergunta válida, para os testes não repetirem o literal. */
function pergunta(enunciado = "Qual a capital do Brasil?", segundos = 20) {
  return {
    enunciado,
    segundos,
    alternativas: [
      { texto: "Brasília", correta: true },
      { texto: "São Paulo", correta: false },
      { texto: "Rio de Janeiro", correta: false }
    ]
  };
}

/**
 * Cria um quiz pelo caminho normal.
 *
 * Toda criação leva o mínimo de perguntas: o servidor recusa
 * quiz abaixo dele, e quiz vazio nem chega a existir.
 */
/** Só as perguntas ativas — é o que a partida enxerga. */
function ativas(quiz) {
  return quiz.perguntas.filter((p) => p.ativa !== false);
}

/**
 * Completa a lista até `total` com perguntas "Extra N".
 *
 * Todo quiz precisa de MIN_PERGUNTAS ativas. Os testes só se
 * importam com uma ou duas delas; o resto é enchimento, e
 * `principais` o ignora na hora de conferir.
 *
 * Para testar bloqueio, passe total acima do mínimo: num quiz com
 * exatamente o mínimo, bloquear é (corretamente) recusado.
 */
function completar(perguntas, total = MIN_PERGUNTAS) {
  const faltam = Math.max(0, total - perguntas.length);
  return [...perguntas, ...Array.from({ length: faltam }, (_, i) => pergunta(`Extra ${i + 1}`))];
}

/** Enunciados ativos, sem o enchimento. */
function principais(quiz) {
  return ativas(quiz)
    .map((p) => p.enunciado)
    .filter((e) => !e.startsWith("Extra "));
}

/**
 * Pede aprovação e confere que passou.
 *
 * Nos testes a IA é o provedor falso, que aprova tudo que não tem
 * os marcadores [recusar] ou [revisar] no texto.
 */
async function publicar(quiz) {
  const resposta = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
  assert.equal(resposta.dados?.quiz?.situacao, "publicado", JSON.stringify(resposta.dados));
  return resposta;
}

/** Cria uma conta nova e deixa o cliente logado nela. */
async function novaConta(nome) {
  cliente.esquecerCookie();
  await cliente.post("/api/usuarios", {
    nome,
    email: `${nome.toLowerCase()}@exemplo.com`,
    senha: "uma-senha-boa"
  });
  return cliente.cookieAtual;
}

async function criarQuiz(titulo = "Geografia") {
  const { dados } = await cliente.post("/api/quizzes", {
    titulo,
    perguntas: completar([pergunta("Pergunta inicial")])
  });
  return dados.quiz;
}

describe("POST /api/quizzes", () => {
  it("cria o quiz com as perguntas, numa requisição só", async () => {
    const resposta = await cliente.post("/api/quizzes", {
      titulo: "Geografia",
      descricao: "Capitais do mundo",
      perguntas: completar([pergunta("Primeira"), pergunta("Segunda")])
    });

    assert.equal(resposta.status, 201);
    assert.equal(resposta.dados.quiz.titulo, "Geografia");

    const { dados } = await cliente.get(`/api/quizzes/${resposta.dados.quiz.id}`);
    assert.equal(dados.quiz.perguntas.length, MIN_PERGUNTAS);
  });

  it("recusa criar quiz com menos perguntas que o mínimo", async () => {
    // Partida de três perguntas acaba antes de a sala esquentar,
    // e o ranking soma pontos por pergunta: com um piso comum,
    // partidas de quizzes diferentes ficam comparáveis.
    const resposta = await cliente.post("/api/quizzes", {
      titulo: "Curto demais",
      perguntas: completar([], MIN_PERGUNTAS - 1)
    });

    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, new RegExp(`pelo menos ${MIN_PERGUNTAS}`));
    assert.match(resposta.dados.erro, /falta 1/);

    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes.length, 0);
  });

  it("recusa criar quiz sem pergunta nenhuma", async () => {
    // Antes dava para criar vazio e preencher depois. Quando a
    // segunda requisição falhava, sobrava um quiz órfão no
    // catálogo: não abria sala e ninguém sabia de onde veio.
    for (const perguntas of [undefined, [], null]) {
      const resposta = await cliente.post("/api/quizzes", {
        titulo: "Quiz vazio",
        perguntas
      });

      assert.equal(resposta.status, 400, String(perguntas));
    }
  });

  it("não deixa quiz nenhum para trás quando a criação falha", async () => {
    // A pergunta é inválida (uma alternativa só), então o INSERT
    // do quiz tem que ser desfeito junto.
    const ruim = pergunta("Inválida");
    ruim.alternativas = [{ texto: "Única", correta: true }];

    const resposta = await cliente.post("/api/quizzes", {
      titulo: "Não deveria existir",
      perguntas: completar([ruim])
    });

    assert.equal(resposta.status, 400);

    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes.length, 0);
  });

  it("recusa título vazio", async () => {
    const resposta = await cliente.post("/api/quizzes", { titulo: "   " });
    assert.equal(resposta.status, 400);
  });

  it("exige login", async () => {
    cliente.esquecerCookie();
    const resposta = await cliente.post("/api/quizzes", { titulo: "Geografia" });
    assert.equal(resposta.status, 401);
  });
});

describe("GET /api/quizzes", () => {
  it("lista com a contagem de perguntas", async () => {
    const quiz = await criarQuiz();
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta(), pergunta("Qual o maior rio?")], MIN_PERGUNTAS + 2)
    });
    await publicar(quiz);

    const resposta = await cliente.get("/api/quizzes");

    assert.equal(resposta.dados.quizzes.length, 1);
    assert.equal(resposta.dados.quizzes[0].perguntas, MIN_PERGUNTAS + 2);
  });

  it("abre para visitante, sem login", async () => {
    // O catálogo é a primeira tela do site. Se ele exigisse
    // sessão, a porta de entrada seria um formulário de login.
    await publicar(await criarQuiz("Aberto a todos"));

    cliente.esquecerCookie();
    const resposta = await cliente.get("/api/quizzes");

    assert.equal(resposta.status, 200);
    assert.equal(resposta.dados.quizzes.length, 1);
    assert.equal(resposta.dados.quizzes[0].titulo, "Aberto a todos");
  });

  it("mostra o quiz de outra pessoa, com o nome do autor", async () => {
    await publicar(await criarQuiz("De quem veio antes"));

    cliente.esquecerCookie();
    await cliente.post("/api/usuarios", {
      nome: "Outra",
      email: "outra@exemplo.com",
      senha: "uma-senha-boa"
    });
    await publicar(await criarQuiz("Meu"));

    const { dados } = await cliente.get("/api/quizzes");
    const porTitulo = Object.fromEntries(dados.quizzes.map((q) => [q.titulo, q]));

    assert.equal(dados.quizzes.length, 2);
    assert.equal(porTitulo["De quem veio antes"].autor, "Apresentador");
    assert.equal(porTitulo["De quem veio antes"].meu, false);
    assert.equal(porTitulo["Meu"].meu, true);
  });

  it("?meus=1 devolve só os seus", async () => {
    await criarQuiz("Da outra pessoa");

    cliente.esquecerCookie();
    await cliente.post("/api/usuarios", {
      nome: "Outra",
      email: "outra@exemplo.com",
      senha: "uma-senha-boa"
    });
    await criarQuiz("O meu");

    const { dados } = await cliente.get("/api/quizzes?meus=1");

    assert.deepEqual(dados.quizzes.map((q) => q.titulo), ["O meu"]);
  });

  it("?meus=1 sem sessão devolve vazio, e não o catálogo todo", async () => {
    // Devolver tudo a quem pediu "só os meus" seria mentir sobre
    // de quem são aquelas linhas.
    await criarQuiz();

    cliente.esquecerCookie();
    const { dados } = await cliente.get("/api/quizzes?meus=1");

    assert.deepEqual(dados.quizzes, []);
  });
});

describe("GET /api/quizzes/:id", () => {
  it("o dono recebe o gabarito", async () => {
    const quiz = await criarQuiz();

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const alternativas = dados.quiz.perguntas[0].alternativas;

    assert.equal(dados.quiz.meu, true);
    assert.ok(alternativas.some((a) => a.correta === true), "falta a correta");
  });

  it("visitante NÃO recebe o gabarito", async () => {
    // Catálogo aberto não pode virar lista de respostas: bastaria
    // abrir o DevTools antes de entrar na sala para jogar sabendo
    // tudo.
    const quiz = await criarQuiz();
    await publicar(quiz);

    cliente.esquecerCookie();
    const { status, dados } = await cliente.get(`/api/quizzes/${quiz.id}`);

    assert.equal(status, 200);
    assert.equal(dados.quiz.titulo, "Geografia");

    for (const p of dados.quiz.perguntas) {
      for (const a of p.alternativas) {
        // Ausente, não `false`: mandá-la falsa em todas seria uma
        // afirmação errada.
        assert.ok(!("correta" in a), "vazou o gabarito: " + JSON.stringify(a));
      }
    }
  });

  it("visitante não vê pergunta bloqueada", async () => {
    const quiz = await criarQuiz();

    // Uma acima do mínimo, para o bloqueio ser aceito.
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Fica"), pergunta("Sai")], MIN_PERGUNTAS + 1)
    });
    await publicar(quiz);

    const { dados: antes } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const alvo = antes.quiz.perguntas.find((p) => p.enunciado === "Sai");

    // Bloquear não tira do catálogo: não acrescenta conteúdo, e a
    // pergunta bloqueada já tinha sido lida pela moderação.
    await cliente.patch(`/api/quizzes/${quiz.id}/perguntas/${alvo.id}`, {
      ativa: false
    });

    cliente.esquecerCookie();
    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);

    assert.deepEqual(principais(dados.quiz), ["Fica"]);
    assert.equal(dados.quiz.perguntas.length, MIN_PERGUNTAS);
  });
});

describe("PUT /api/quizzes/:id/perguntas", () => {
  it("salva perguntas e alternativas na ordem", async () => {
    const quiz = await criarQuiz();

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Primeira"), pergunta("Segunda"), pergunta("Terceira")])
    });

    assert.equal(resposta.status, 200);

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);

    assert.deepEqual(principais(dados.quiz), ["Primeira", "Segunda", "Terceira"]);
    assert.equal(ativas(dados.quiz)[0].alternativas.length, 3);
    assert.equal(ativas(dados.quiz)[0].alternativas[0].correta, true);
  });

  it("pergunta que sai da lista é DESATIVADA, nunca apagada", async () => {
    // Apagar é irreversível e a pergunta é referenciada por
    // histórico de partida. Quem some da tela sai da partida,
    // mas continua guardada — e dá para reativar.
    const quiz = await criarQuiz();

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Antiga 1"), pergunta("Antiga 2")])
    });

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Nova única")])
    });

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);

    // Para a partida, só a nova (mais o enchimento).
    assert.deepEqual(principais(dados.quiz), ["Nova única"]);

    // Mas as antigas continuam no banco, desativadas.
    const desativadas = dados.quiz.perguntas
      .filter((p) => p.ativa === false)
      .map((p) => p.enunciado);

    assert.ok(desativadas.includes("Antiga 1"));
    assert.ok(desativadas.includes("Antiga 2"));
  });

  it("apaga de vez a pergunta pedida, se o quiz nunca foi jogado", async () => {
    const quiz = await criarQuiz();
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Com palavrão"), pergunta("Fica")], MIN_PERGUNTAS + 1)
    });
    const { dados: antes } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const ruim = antes.quiz.perguntas.find((p) => p.enunciado === "Com palavrão");

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: ativas(antes.quiz).filter((p) => p.id !== ruim.id),
      apagar: [ruim.id]
    });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.dados.apagadas, 1);

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.ok(!dados.quiz.perguntas.some((p) => p.enunciado === "Com palavrão"), "não sobra nem desativada");
  });

  it("quiz já jogado não apaga: a pergunta pedida é só desativada", async () => {
    const quiz = await criarQuiz();
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Já jogada")], MIN_PERGUNTAS + 1)
    });
    await pool.query(
      `INSERT INTO resultados (quiz_id, sala, jogador_id, apelido, pontos, posicao)
       VALUES ($1, 'SALAX1', 'j1', 'Ana', 100, 1)`,
      [quiz.id]
    );
    const { dados: antes } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const alvo = antes.quiz.perguntas.find((p) => p.enunciado === "Já jogada");

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: ativas(antes.quiz).filter((p) => p.id !== alvo.id),
      apagar: [alvo.id]
    });
    assert.equal(resposta.dados.apagadas, 0);

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(dados.quiz.perguntas.find((p) => p.id === alvo.id).ativa, false);
  });

  it("quiz recusado apaga de vez mesmo já jogado, e o histórico de partidas fica", async () => {
    const quiz = await criarQuiz("Precisa corrigir");
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Imprópria")], MIN_PERGUNTAS + 1)
    });
    await pool.query(
      `INSERT INTO resultados (quiz_id, sala, jogador_id, apelido, pontos, posicao)
       VALUES ($1, 'SALAX2', 'j1', 'Ana', 100, 1)`,
      [quiz.id]
    );
    await pool.query("UPDATE quizzes SET situacao = 'recusado' WHERE id = $1", [quiz.id]);

    const { dados: antes } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const alvo = antes.quiz.perguntas.find((p) => p.enunciado === "Imprópria");

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: ativas(antes.quiz).filter((p) => p.id !== alvo.id),
      apagar: [alvo.id]
    });
    assert.equal(resposta.dados.apagadas, 1);

    const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM resultados WHERE quiz_id = $1", [quiz.id]);
    assert.equal(rows[0].n, 1);
  });

  it("em correção (recusado com histórico), só as perguntas mudam", async () => {
    const quiz = await criarQuiz("Devolvido para correção");
    await pool.query("UPDATE quizzes SET situacao = 'recusado', partidas = 7 WHERE id = $1", [quiz.id]);

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(dados.quiz.em_correcao, true);

    // Título novo: não.
    const titulo = await cliente.patch(`/api/quizzes/${quiz.id}`, { titulo: "Outro quiz qualquer" });
    assert.equal(titulo.status, 409);
    assert.match(titulo.dados.erro, /correção/);

    // O mesmo título (o editor manda sempre): passa.
    const igual = await cliente.patch(`/api/quizzes/${quiz.id}`, { titulo: "Devolvido para correção" });
    assert.equal(igual.status, 200);

    // As perguntas: sim.
    const perguntas = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Corrigida")])
    });
    assert.equal(perguntas.status, 200);
  });

  it("recusado na primeira tentativa, sem histórico, edita tudo", async () => {
    const quiz = await criarQuiz("Primeira tentativa [recusar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(dados.quiz.situacao, "recusado");
    assert.equal(dados.quiz.em_correcao, false);

    const titulo = await cliente.patch(`/api/quizzes/${quiz.id}`, { titulo: "Título novo" });
    assert.equal(titulo.status, 200);
  });

  it("reativa uma pergunta mandando ela de volta com o id", async () => {
    const quiz = await criarQuiz();

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Vai e volta"), pergunta("Fica")], MIN_PERGUNTAS + 1)
    });

    const { dados: antes } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const alvo = ativas(antes.quiz).find((p) => p.enunciado === "Vai e volta");

    // Desativa explicitamente, sem tirar da lista.
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: ativas(antes.quiz).map((p) => ({
        ...p,
        ativa: p.id !== alvo.id
      }))
    });

    const { dados: meio } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(meio.quiz.perguntas.find((p) => p.id === alvo.id).ativa, false);

    // E volta: as ativas de agora mais ela. Reativar TODAS traria de
    // volta também as antigas que repetem as atuais — e pergunta
    // repetida é recusada.
    const alvoDeVolta = { ...meio.quiz.perguntas.find((p) => p.id === alvo.id), ativa: true };
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: [...ativas(meio.quiz), alvoDeVolta]
    });

    const { dados: depois } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(depois.quiz.perguntas.find((p) => p.id === alvo.id).ativa, true);
  });

  it("recusa deixar o quiz sem nenhuma pergunta ativa", async () => {
    // Um quiz só com desativadas abriria uma sala que termina
    // na primeira tela.
    const quiz = await criarQuiz();

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: dados.quiz.perguntas.map((p) => ({ ...p, ativa: false }))
    });

    assert.equal(resposta.status, 400);
  });

  it("recusa salvar com menos perguntas ativas que o mínimo", async () => {
    const quiz = await criarQuiz();

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([], MIN_PERGUNTAS - 1)
    });

    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, new RegExp(`pelo menos ${MIN_PERGUNTAS}`));
  });

  it("desativadas não contam para o mínimo", async () => {
    // Doze na lista, mas três desativadas: sobram nove ativas, e
    // é isso que a partida teria.
    const quiz = await criarQuiz();

    const lista = completar([], MIN_PERGUNTAS + 2).map((p, i) => ({ ...p, ativa: i >= 3 }));

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, { perguntas: lista });
    assert.equal(resposta.status, 400);
  });

  it("recusa salvar com pergunta repetida, dizendo qual", async () => {
    const quiz = await criarQuiz();

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Qual é a capital do Brasil?"), pergunta("qual e a CAPITAL do brasil")])
    });

    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, /Pergunta 2 repete a pergunta 1/);
  });

  it("não deixa criar quiz com pergunta repetida", async () => {
    const resposta = await cliente.post("/api/quizzes", {
      titulo: "Repetido",
      perguntas: completar([pergunta("A mesma"), pergunta("A mesma.")])
    });

    assert.equal(resposta.status, 400);

    const { dados } = await cliente.get("/api/quizzes?meus=1");
    assert.equal(dados.quizzes.length, 0);
  });

  it("as desativadas não contam para o limite de perguntas", async () => {
    // Pergunta nunca se apaga, então as desativadas se acumulam. Se
    // contassem para o limite, um quiz pararia de salvar depois de
    // algumas trocas — foi o que travou um quiz real, com 220
    // perguntas guardadas e só 20 ativas.
    const quiz = await criarQuiz();

    for (let rodada = 0; rodada < 3; rodada++) {
      const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
        perguntas: completar([], 50)
      });
      assert.equal(resposta.status, 200, `rodada ${rodada + 1}`);
    }

    const { rows } = await pool.query(
      "SELECT COUNT(*)::int AS total FROM perguntas WHERE quiz_id = $1",
      [quiz.id]
    );
    assert.ok(rows[0].total > 50, "as antigas continuam guardadas");

    const demais = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([], MAX_PERGUNTAS + 1)
    });
    assert.equal(demais.status, 400);
    assert.match(demais.dados.erro, new RegExp(`${MAX_PERGUNTAS} perguntas ativas`));
  });

  it("a contagem do catálogo conta só as ativas", async () => {
    const quiz = await criarQuiz();

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Uma")], MIN_PERGUNTAS + 3)
    });

    // Troca a lista: as treze anteriores viram desativadas.
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Só esta")])
    });

    // Pela lista do dono: editar acabou de tirar o quiz do catálogo.
    const { dados } = await cliente.get("/api/quizzes?meus=1");
    assert.equal(dados.quizzes[0].perguntas, MIN_PERGUNTAS);
  });

  it("um PUT recusado não apaga as perguntas que já estavam salvas", async () => {
    // A validação roda ANTES de abrir a transação, de propósito.
    // Se rodasse depois do DELETE, uma pergunta mal preenchida no
    // fim da lista destruiria o trabalho já salvo.
    const quiz = await criarQuiz();

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Original A"), pergunta("Original B")])
    });

    const ruim = pergunta("Esta não vale");
    ruim.alternativas = [{ texto: "Única", correta: true }]; // mínimo são 2

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Nova 1"), ruim])
    });

    assert.equal(resposta.status, 400);

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);

    assert.deepEqual(principais(dados.quiz), ["Original A", "Original B"]);
  });

  it("recusa pergunta sem alternativa correta", async () => {
    const quiz = await criarQuiz();

    const semCorreta = pergunta();
    semCorreta.alternativas = semCorreta.alternativas.map((a) => ({ ...a, correta: false }));

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([semCorreta])
    });

    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, /correta/);
  });

  it("recusa pergunta com duas corretas", async () => {
    const quiz = await criarQuiz();

    const duasCorretas = pergunta();
    duasCorretas.alternativas[1].correta = true;

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([duasCorretas])
    });

    assert.equal(resposta.status, 400);
  });

  it("diz QUAL pergunta está errada", async () => {
    // Numa lista de 15, "pergunta inválida" não ajuda ninguém.
    const quiz = await criarQuiz();

    const ruim = pergunta();
    ruim.segundos = 1;

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta(), pergunta(), ruim])
    });

    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, /Pergunta 3/);
  });

  it("não deixa editar quiz de outra pessoa", async () => {
    const quiz = await criarQuiz();

    cliente.esquecerCookie();
    await cliente.post("/api/usuarios", {
      nome: "Invasor",
      email: "invasor@exemplo.com",
      senha: "uma-senha-boa"
    });

    const resposta = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta()])
    });

    assert.equal(resposta.status, 404);
  });
});

describe("PATCH /api/quizzes/:id/perguntas/:perguntaId", () => {
  it("bloqueia uma pergunta na hora, sem salvar o quiz", async () => {
    // Num quiz já apresentado não há botão de salvar: bloquear
    // é a única mudança permitida, e tem que valer no clique.
    const quiz = await criarQuiz();

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Fica"), pergunta("Sai")], MIN_PERGUNTAS + 1)
    });

    const { dados: antes } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const alvo = ativas(antes.quiz).find((p) => p.enunciado === "Sai");

    const resposta = await cliente.patch(
      `/api/quizzes/${quiz.id}/perguntas/${alvo.id}`,
      { ativa: false }
    );

    assert.equal(resposta.status, 200);

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.deepEqual(principais(dados.quiz), ["Fica"]);
  });

  it("desbloqueia de volta", async () => {
    const quiz = await criarQuiz();

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Uma"), pergunta("Outra")], MIN_PERGUNTAS + 1)
    });

    const { dados: antes } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const alvo = ativas(antes.quiz)[1];

    await cliente.patch(`/api/quizzes/${quiz.id}/perguntas/${alvo.id}`, { ativa: false });
    await cliente.patch(`/api/quizzes/${quiz.id}/perguntas/${alvo.id}`, { ativa: true });

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(ativas(dados.quiz).length, MIN_PERGUNTAS + 1);
  });

  it("recusa bloquear quando o quiz ficaria abaixo do mínimo", async () => {
    // Num quiz travado (já apresentado) não dá para acrescentar
    // pergunta: deixar bloquear abaixo do mínimo o deixaria sem
    // abrir sala para sempre.
    const quiz = await criarQuiz(); // exatamente o mínimo

    const { dados: antes } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const qualquer = ativas(antes.quiz)[0];

    const resposta = await cliente.patch(
      `/api/quizzes/${quiz.id}/perguntas/${qualquer.id}`,
      { ativa: false }
    );

    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, new RegExp(`pelo menos ${MIN_PERGUNTAS}`));

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(ativas(dados.quiz).length, MIN_PERGUNTAS);
  });

  it("não bloqueia pergunta de quiz de outra pessoa", async () => {
    const quiz = await criarQuiz();

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Uma"), pergunta("Outra")], MIN_PERGUNTAS + 1)
    });

    const { dados: antes } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const alvo = ativas(antes.quiz)[0];

    cliente.esquecerCookie();
    await cliente.post("/api/usuarios", {
      nome: "Invasor",
      email: "invasor@exemplo.com",
      senha: "uma-senha-boa"
    });

    const resposta = await cliente.patch(
      `/api/quizzes/${quiz.id}/perguntas/${alvo.id}`,
      { ativa: false }
    );

    assert.equal(resposta.status, 404);
  });
});

describe("POST /api/quizzes/:id/copia", () => {
  it("cria uma cópia independente, com as perguntas", async () => {
    // Existe para não precisar proibir a edição de um quiz que
    // já funciona: quem quer mudar leva uma versão própria.
    const quiz = await criarQuiz("Geografia");

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Uma"), pergunta("Duas")])
    });

    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/copia`);

    assert.equal(resposta.status, 201);
    assert.equal(resposta.dados.quiz.titulo, "Geografia (cópia)");
    assert.notEqual(resposta.dados.quiz.id, quiz.id);

    const { dados } = await cliente.get(`/api/quizzes/${resposta.dados.quiz.id}`);

    assert.deepEqual(principais(dados.quiz), ["Uma", "Duas"]);
    assert.equal(dados.quiz.perguntas.length, MIN_PERGUNTAS);
    assert.equal(ativas(dados.quiz)[0].alternativas.length, 3);
    assert.equal(ativas(dados.quiz)[0].alternativas[0].correta, true);
  });

  it("a cópia não herda o histórico de acessos", async () => {
    // A audiência é do original. Uma cópia nascer com 300
    // acessos seria mentira sobre algo nunca apresentado.
    const quiz = await criarQuiz();
    await publicar(quiz);

    await cliente.post("/api/salas", { quiz_id: quiz.id });
    await cliente.post("/api/salas", { quiz_id: quiz.id });

    const { dados: copia } = await cliente.post(`/api/quizzes/${quiz.id}/copia`);

    assert.equal(copia.quiz.partidas, 0);

    const { dados } = await cliente.get("/api/quizzes");
    const original = dados.quizzes.find((q) => q.id === quiz.id);

    assert.equal(original.partidas, 2);
  });

  it("mexer na cópia não mexe no original", async () => {
    const quiz = await criarQuiz();

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Original")])
    });

    const { dados: copia } = await cliente.post(`/api/quizzes/${quiz.id}/copia`);

    await cliente.put(`/api/quizzes/${copia.quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Mexida"), pergunta("Outra mexida")])
    });

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);

    assert.deepEqual(principais(dados.quiz), ["Original"]);
  });

  it("não copia as perguntas desativadas", async () => {
    // Elas foram aposentadas por algum motivo; carregar o lixo
    // de um quiz para dentro do novo não ajudaria ninguém.
    const quiz = await criarQuiz();

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Fica"), pergunta("Sai")])
    });

    // Lista nova inteira: as dez anteriores viram desativadas, e o
    // original passa a ter trinta linhas, das quais dez ativas.
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Fica")])
    });

    const { dados: copia } = await cliente.post(`/api/quizzes/${quiz.id}/copia`);
    const { dados } = await cliente.get(`/api/quizzes/${copia.quiz.id}`);

    assert.equal(dados.quiz.perguntas.length, MIN_PERGUNTAS);
  });

  it("copia o quiz de outra pessoa, e a cópia nasce no nome de quem copiou", async () => {
    // É o que torna o catálogo público utilizável: quem gostou de
    // um quiz alheio leva uma versão própria em vez de pedir
    // permissão para mexer no original.
    const quiz = await criarQuiz("Original de outra pessoa");
    await publicar(quiz);

    cliente.esquecerCookie();
    await cliente.post("/api/usuarios", {
      nome: "Copiadora",
      email: "copiadora@exemplo.com",
      senha: "uma-senha-boa"
    });

    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/copia`);
    assert.equal(resposta.status, 201);

    // Nasceu no nome de quem copiou — então editar a cópia é
    // editar o que é seu.
    const { dados } = await cliente.get(`/api/quizzes/${resposta.dados.quiz.id}`);
    assert.equal(dados.quiz.autor, "Copiadora");
    assert.equal(dados.quiz.meu, true);

    // E o original segue de pé, intocado.
    const { dados: lista } = await cliente.get("/api/quizzes");
    assert.ok(lista.quizzes.some((q) => q.titulo === "Original de outra pessoa"));
  });

  it("exige login para copiar", async () => {
    const quiz = await criarQuiz();

    cliente.esquecerCookie();
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/copia`);

    assert.equal(resposta.status, 401);
  });
});

describe("DELETE /api/quizzes/:id", () => {
  it("apaga o quiz com perguntas e alternativas", async () => {
    const quiz = await criarQuiz();
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, { perguntas: completar([pergunta()]) });

    const resposta = await cliente.delete(`/api/quizzes/${quiz.id}`);
    assert.equal(resposta.status, 204);

    // ON DELETE CASCADE em cadeia: quiz -> perguntas -> alternativas.
    const { rows } = await pool.query("SELECT COUNT(*)::int AS total FROM alternativas");
    assert.equal(rows[0].total, 0);
  });

  it("quiz do catálogo não se apaga: é do site, e o autor fica com o crédito", async () => {
    const rascunho = await criarQuiz("Ainda meu");
    const publicado = await criarQuiz("Já do site");
    await publicar(publicado);

    const { dados: meus } = await cliente.get("/api/quizzes?meus=1");
    const doSite = Object.fromEntries(meus.quizzes.map((q) => [q.titulo, q.do_site]));
    assert.deepEqual(doSite, { "Ainda meu": false, "Já do site": true });

    const recusa = await cliente.delete(`/api/quizzes/${publicado.id}`);
    assert.equal(recusa.status, 409);
    assert.match(recusa.dados.erro, /duplique/);

    const { dados: catalogo } = await cliente.get("/api/quizzes");
    assert.deepEqual(catalogo.quizzes.map((q) => q.titulo), ["Já do site"]);

    // O rascunho continua sendo dele para apagar.
    assert.equal((await cliente.delete(`/api/quizzes/${rascunho.id}`)).status, 204);
  });

  it("apagar a conta leva os rascunhos, mas o quiz do catálogo fica, sem autor", async () => {
    await criarQuiz("Rascunho");
    const publicado = await criarQuiz("No catálogo");
    await publicar(publicado);

    await pool.query("DELETE FROM usuarios WHERE email = 'dono@exemplo.com'");

    const { rows } = await pool.query("SELECT titulo, usuario_id FROM quizzes");
    assert.deepEqual(rows, [{ titulo: "No catálogo", usuario_id: null }]);

    cliente.esquecerCookie();
    const { dados: catalogo } = await cliente.get("/api/quizzes");
    assert.equal(catalogo.quizzes.length, 1);
    assert.equal(catalogo.quizzes[0].autor, null);
    assert.equal(catalogo.quizzes[0].autor_situacao, "desconhecido");

    const { status, dados } = await cliente.get(`/api/quizzes/${publicado.id}`);
    assert.equal(status, 200);
    assert.equal(dados.quiz.autor_situacao, "desconhecido");
  });
});

describe("perfil público: onde a pessoa mais pontuou", () => {
  async function jogar(quizId, usuarioId, pontos, sala, vale = true) {
    await pool.query(
      `INSERT INTO resultados (quiz_id, sala, jogador_id, apelido, pontos, posicao, usuario_id, vale_ranking)
       VALUES ($1, $2, 'j1', 'Dono', $3, 1, $4, $5)`,
      [quizId, sala, pontos, usuarioId, vale]
    );
  }

  it("lista os quizzes do catálogo pelo recorde, e esconde rascunho e partida que não valeu", async () => {
    const { dados: eu } = await cliente.get("/api/usuarios/eu");
    const id = eu.usuario.id;

    const muito = await criarQuiz("Muito ponto");
    const pouco = await criarQuiz("Pouco ponto");
    const rascunho = await criarQuiz("Sala privada");
    await publicar(muito);
    await publicar(pouco);

    await jogar(muito.id, id, 4000, "SALA1");
    await jogar(muito.id, id, 5000, "SALA2");
    await jogar(pouco.id, id, 4500, "SALA3");
    await jogar(pouco.id, id, 4600, "SALA6");
    await jogar(pouco.id, id, 4700, "SALA7");
    await jogar(pouco.id, id, 9999, "SALA4", false);
    await jogar(rascunho.id, id, 8000, "SALA5");

    cliente.esquecerCookie();
    const { status, dados } = await cliente.get(`/api/usuarios/${id}/jogados`);

    assert.equal(status, 200);
    assert.deepEqual(
      dados.quizzes.map((q) => [q.titulo, q.pontos, q.partidas, q.recorde]),
      // "Pouco ponto" soma mais (13.800), mas o recorde é menor: vem depois.
      [["Muito ponto", 9000, 2, 5000], ["Pouco ponto", 13800, 3, 4700]]
    );
    assert.equal(dados.quizzes_diferentes, 2);
    assert.equal(typeof dados.categoria_favorita, "string");
  });

  it("o histórico público só tem partida que valeu, em quiz do catálogo", async () => {
    const { dados: eu } = await cliente.get("/api/usuarios/eu");
    const id = eu.usuario.id;

    const publicado = await criarQuiz("No ar");
    const rascunho = await criarQuiz("Sala privada");
    await publicar(publicado);

    await jogar(publicado.id, id, 3000, "SALA1");
    await jogar(publicado.id, id, 9999, "SALA2", false);
    await jogar(rascunho.id, id, 8000, "SALA3");

    cliente.esquecerCookie();
    const { status, dados } = await cliente.get(`/api/usuarios/${id}/partidas`);

    assert.equal(status, 200);
    assert.deepEqual(dados.partidas.map((p) => [p.quiz, p.pontos]), [["No ar", 3000]]);
  });

  it("quem nunca jogou tem a lista vazia", async () => {
    const { dados: eu } = await cliente.get("/api/usuarios/eu");
    const { dados } = await cliente.get(`/api/usuarios/${eu.usuario.id}/jogados`);

    assert.deepEqual(dados, { quizzes: [], categoria_favorita: null, quizzes_diferentes: 0 });
  });
});

describe("nome de conta único", () => {
  it("não cria outra conta com o mesmo nome, nem trocando maiúsculas", async () => {
    await novaConta("Beatriz");

    cliente.esquecerCookie();
    const resposta = await cliente.post("/api/usuarios", {
      nome: "  beatriz ",
      email: "outra@exemplo.com",
      senha: "uma-senha-boa"
    });

    assert.equal(resposta.status, 409);
    assert.match(resposta.dados.erro, /em uso/);
  });

  it("avisa se o nome está livre, e o próprio nome conta como livre", async () => {
    await novaConta("Beatriz");

    const { dados: meu } = await cliente.get("/api/usuarios/nome-disponivel?nome=BEATRIZ");
    assert.equal(meu.disponivel, true);

    cliente.esquecerCookie();
    const { dados: ocupado } = await cliente.get("/api/usuarios/nome-disponivel?nome=beatriz");
    const { dados: livre } = await cliente.get("/api/usuarios/nome-disponivel?nome=Ninguém");
    assert.equal(ocupado.disponivel, false);
    assert.equal(livre.disponivel, true);
  });

  it("não troca o nome para um que já tem dono", async () => {
    await novaConta("Beatriz");
    await novaConta("Carla");

    const resposta = await cliente.patch("/api/usuarios/eu", { nome: "Beatriz" });
    assert.equal(resposta.status, 409);
  });
});

describe("notificações", () => {
  it("o autor é avisado do que a moderação decidiu, e só ele vê", async () => {
    const donoCookie = cliente.cookieAtual;
    const quiz = await criarQuiz("Na dúvida [revisar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);

    // A análise mandou para revisão: já há uma notificação.
    let { dados } = await cliente.get("/api/notificacoes");
    assert.equal(dados.nao_lidas, 1);
    assert.equal(dados.notificacoes[0].tipo, "em-revisao");

    // O administrador recusa com um recado.
    await pool.query("UPDATE usuarios SET admin = TRUE WHERE email = 'dono@exemplo.com'");
    const { dados: fila } = await cliente.get("/api/moderacao/fila");
    await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "recusar",
      motivo: "A pergunta 3 está com o gabarito errado.",
      versao: fila.fila[0].versao
    });

    ({ dados } = await cliente.get("/api/notificacoes"));
    assert.equal(dados.nao_lidas, 2);
    assert.equal(dados.notificacoes[0].tipo, "recusado");
    assert.equal(dados.notificacoes[0].mensagem, "A pergunta 3 está com o gabarito errado.");
    assert.equal(dados.notificacoes[0].quiz_situacao, "recusado");
    assert.equal(dados.notificacoes[0].quiz_titulo, "Na dúvida [revisar]");

    // Outra pessoa não vê nem mexe.
    await novaConta("Bisbilhoteira");
    const { dados: dela } = await cliente.get("/api/notificacoes");
    assert.equal(dela.notificacoes.length, 0);
    const mexer = await cliente.patch(`/api/notificacoes/${dados.notificacoes[0].id}`, { lida: true });
    assert.equal(mexer.status, 404);

    // O autor marca uma como lida, depois todas.
    cliente.definirCookie(donoCookie);
    await cliente.patch(`/api/notificacoes/${dados.notificacoes[0].id}`, { lida: true });
    ({ dados } = await cliente.get("/api/notificacoes"));
    assert.equal(dados.nao_lidas, 1);
    await cliente.post("/api/notificacoes/lidas", {});
    ({ dados } = await cliente.get("/api/notificacoes?nao_lidas=1"));
    assert.equal(dados.nao_lidas, 0);
    assert.equal(dados.notificacoes.length, 0);
  });

  it("o autor dispensa o recado, e um recado novo aparece de novo", async () => {
    const quiz = await criarQuiz("Com recado [revisar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);

    const dispensa = await cliente.post(`/api/quizzes/${quiz.id}/recado/dispensar`);
    assert.equal(dispensa.status, 204);
    let { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(dados.quiz.recado_dispensado, true);

    // A moderação decide de novo, com outro motivo: o recado volta.
    await pool.query("UPDATE usuarios SET admin = TRUE WHERE email = 'dono@exemplo.com'");
    const { dados: fila } = await cliente.get("/api/moderacao/fila");
    await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "recusar", motivo: "Corrija a pergunta 2.", versao: fila.fila[0].versao
    });
    ({ dados } = await cliente.get(`/api/quizzes/${quiz.id}`));
    assert.equal(dados.quiz.recado_dispensado, false);

    // Ninguém mais dispensa o recado dos outros.
    await novaConta("Intrometida");
    const alheio = await cliente.post(`/api/quizzes/${quiz.id}/recado/dispensar`);
    assert.equal(alheio.status, 404);
  });

  it("o autor contesta a recusa, o admin responde e o autor é avisado", async () => {
    const quiz = await criarQuiz("Recusado [recusar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);

    // Contestação curta demais não vale.
    const curta = await cliente.post(`/api/quizzes/${quiz.id}/contestacao`, { mensagem: "não" });
    assert.equal(curta.status, 400);

    const contesta = await cliente.post(`/api/quizzes/${quiz.id}/contestacao`, {
      mensagem: "A pergunta citada não tem palavrão, é o nome de uma cidade."
    });
    assert.equal(contesta.status, 201);

    // Uma por versão.
    const denovo = await cliente.post(`/api/quizzes/${quiz.id}/contestacao`, { mensagem: "Insisto, está certo." });
    assert.equal(denovo.status, 409);

    // Na fila, com a mensagem do autor e o motivo da recusa.
    await pool.query("UPDATE usuarios SET admin = TRUE WHERE email = 'dono@exemplo.com'");
    const { dados: fila } = await cliente.get("/api/moderacao/fila");
    const item = fila.fila.find((q) => q.id === quiz.id);
    assert.equal(item.moderacao_por, "contestacao");
    assert.match(item.contestacao.mensagem, /nome de uma cidade/);
    assert.ok(item.contestacao.motivo_recusa);

    await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "publicar", motivo: "Você tem razão, foi um engano.", versao: item.versao
    });

    const { dados } = await cliente.get("/api/notificacoes");
    assert.deepEqual(dados.notificacoes.slice(0, 2).map((n) => n.tipo), ["contestacao-aceita", "contestacao-enviada"]);
    assert.equal(dados.notificacoes[0].mensagem, "Você tem razão, foi um engano.");
  });

  it("a IA lê a contestação e sugere a resposta, com o recado pronto", async () => {
    const quiz = await criarQuiz("Recusado [recusar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    await cliente.post(`/api/quizzes/${quiz.id}/contestacao`, {
      mensagem: "Eu quis dizer outra coisa, leiam de novo. [aceitar]"
    });
    await esperarContestacoes();

    await pool.query("UPDATE usuarios SET admin = TRUE WHERE email = 'dono@exemplo.com'");
    const { dados } = await cliente.get("/api/moderacao/fila");
    const item = dados.fila.find((q) => q.id === quiz.id);
    assert.equal(item.contestacao.analise, "pronta");
    assert.equal(item.contestacao.decisao_ia, "aceitar");
    assert.match(item.sugestao, /Aceitar/);
    assert.match(item.recado, /Você tem razão/);
  });

  it("ler a notificação conta como ler o recado", async () => {
    const quiz = await criarQuiz("Lido uma vez [revisar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);

    await cliente.post("/api/notificacoes/lidas", {});
    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(dados.quiz.recado_dispensado, true);
  });

  it("publicar direto também avisa, e sem conta não há notificação", async () => {
    const quiz = await criarQuiz("Tudo certo");
    await publicar(quiz);

    const { dados } = await cliente.get("/api/notificacoes");
    assert.equal(dados.notificacoes[0].tipo, "publicado");

    cliente.esquecerCookie();
    const { status } = await cliente.get("/api/notificacoes");
    assert.equal(status, 401);
  });
});

describe("publicar como anônimo", () => {
  async function prepararAnonimo() {
    const quiz = await criarQuiz("Sem assinatura");
    await publicar(quiz);
    const { dados: eu } = await cliente.get("/api/usuarios/eu");
    const resposta = await cliente.patch("/api/usuarios/eu", { anonimo: true });
    assert.equal(resposta.status, 200);
    assert.equal(resposta.dados.usuario.anonimo, true);
    return { quiz, donoId: eu.usuario.id };
  }

  it("para os outros, o quiz não tem nome, id, cor nem foto do autor", async () => {
    const { quiz } = await prepararAnonimo();
    cliente.esquecerCookie();

    const { dados: catalogo } = await cliente.get("/api/quizzes");
    const { dados: pagina } = await cliente.get(`/api/quizzes/${quiz.id}`);

    for (const visto of [catalogo.quizzes[0], pagina.quiz]) {
      assert.equal(visto.autor, null);
      assert.equal(visto.autor_id, null);
      assert.equal(visto.autor_cor, null);
      assert.equal(visto.autor_foto, null);
      assert.equal(visto.autor_situacao, "anonimo");
    }
  });

  it("o próprio autor continua se vendo", async () => {
    const { quiz, donoId } = await prepararAnonimo();

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(dados.quiz.autor_id, donoId);
    assert.equal(dados.quiz.autor_situacao, null);
  });

  it("o perfil público não entrega o que a pessoa publicou", async () => {
    const { donoId } = await prepararAnonimo();
    await novaConta("Curiosa");

    const { dados: lista } = await cliente.get(`/api/quizzes?autor=${donoId}`);
    assert.equal(lista.quizzes.length, 0);

    const { dados: perfil } = await cliente.get(`/api/usuarios/${donoId}`);
    assert.equal(perfil.usuario.quizzes, 0);
    assert.equal(perfil.usuario.quiz_destaque, null);
    assert.equal(perfil.usuario.categoria_favorita, null);
    assert.equal("anonimo" in perfil.usuario, false);
  });

  it("desligar devolve o nome ao catálogo", async () => {
    const { donoId } = await prepararAnonimo();
    await cliente.patch("/api/usuarios/eu", { anonimo: false });
    cliente.esquecerCookie();

    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes[0].autor_id, donoId);
    assert.equal(dados.quizzes[0].autor_situacao, null);
  });

  it("anônimo é sim ou não, e salvar o resto do perfil não o desliga", async () => {
    await prepararAnonimo();

    assert.equal((await cliente.patch("/api/usuarios/eu", { anonimo: "sim" })).status, 400);

    await cliente.patch("/api/usuarios/eu", { cor: "roxo" });
    const { dados } = await cliente.get("/api/usuarios/eu");
    assert.equal(dados.usuario.anonimo, true);
  });
});

describe("moderação: só entra no catálogo o que foi aprovado", () => {
  it("quiz novo nasce rascunho: é do dono, mas fica fora do catálogo", async () => {
    const quiz = await criarQuiz("Ainda não");

    assert.equal(quiz.situacao, "rascunho");

    const { dados: catalogo } = await cliente.get("/api/quizzes");
    assert.equal(catalogo.quizzes.length, 0);

    // O dono continua achando em "meus".
    const { dados: meus } = await cliente.get("/api/quizzes?meus=1");
    assert.equal(meus.quizzes[0].situacao, "rascunho");

    // E para os outros ele não existe.
    cliente.esquecerCookie();
    const { status } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(status, 404);
  });

  it("aprovado pela IA entra no catálogo", async () => {
    const quiz = await criarQuiz("Aprovado");
    await publicar(quiz);

    cliente.esquecerCookie();
    const { dados } = await cliente.get("/api/quizzes");
    assert.deepEqual(dados.quizzes.map((q) => q.titulo), ["Aprovado"]);
  });

  it("recusado volta com o motivo e fica fora do catálogo", async () => {
    const quiz = await criarQuiz("Ruim [recusar]");

    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.dados.quiz.situacao, "recusado");
    assert.ok(resposta.dados.quiz.moderacao_motivo);

    // O dono lê o motivo para corrigir...
    const { dados: meus } = await cliente.get("/api/quizzes?meus=1");
    assert.equal(meus.quizzes[0].moderacao_motivo, resposta.dados.quiz.moderacao_motivo);

    // ...e ninguém mais vê o quiz.
    cliente.esquecerCookie();
    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes.length, 0);
  });

  it("dúvida da IA não publica: vai para revisão humana", async () => {
    // Na dúvida, a IA não aprova. Errar recusando custa ao dono uma
    // espera; errar aprovando custa a todo mundo que abrir o site.
    const quiz = await criarQuiz("Talvez [revisar]");

    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    assert.equal(resposta.dados.quiz.situacao, "revisao");

    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes.length, 0);

    // E o dono não pula a fila mandando de novo.
    const outra = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    assert.equal(outra.status, 409);
  });

  it("quiz publicado não se edita: as perguntas ficam como foram aprovadas", async () => {
    // O que está no catálogo é exatamente o que foi aprovado. Para
    // mudar, duplica-se, e a cópia passa pela aprovação de novo.
    const quiz = await criarQuiz("Aprovado e travado");
    await publicar(quiz);

    const edicao = await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Conteúdo novo")])
    });
    assert.equal(edicao.status, 409);
    assert.match(edicao.dados.erro, /Duplicar/);

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.ok(!principais(dados.quiz).includes("Conteúdo novo"));
  });

  it("nem o título de um quiz publicado muda", async () => {
    const quiz = await criarQuiz("Título aprovado");
    await publicar(quiz);

    const resposta = await cliente.patch(`/api/quizzes/${quiz.id}`, { titulo: "Outro título" });
    assert.equal(resposta.status, 409);

    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes[0].titulo, "Título aprovado");
  });

  it("recusado volta a rascunho quando o dono corrige", async () => {
    const quiz = await criarQuiz("Ruim [recusar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);

    const resposta = await cliente.patch(`/api/quizzes/${quiz.id}`, { titulo: "Corrigido" });
    assert.equal(resposta.dados.quiz.situacao, "rascunho");
  });

  it("editar durante a análise invalida a aprovação", async () => {
    // A análise leva segundos. Pedir aprovação e trocar o conteúdo
    // nesse meio-tempo não pode publicar um texto que a IA não leu.
    const quiz = await criarQuiz("Inocente");

    // O que a IA vai ler...
    const lido = await carregarParaModeracao(quiz.id);

    // ...e uma edição chegando antes de o veredito ser gravado.
    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Trocado às escondidas")])
    });

    const resultado = await analisarComIA(lido);
    assert.equal(resultado.mudou, true);

    const { dados } = await cliente.get("/api/quizzes?meus=1");
    assert.equal(dados.quizzes[0].situacao, "rascunho");
  });

  it("só o dono pede aprovação", async () => {
    const quiz = await criarQuiz();

    await novaConta("Intrusa");
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);

    assert.equal(resposta.status, 404);
  });

  it("copiar o rascunho de outra pessoa não é permitido", async () => {
    const quiz = await criarQuiz("Rascunho alheio");

    await novaConta("Curiosa");
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/copia`);

    assert.equal(resposta.status, 404);
  });

  it("a cópia nasce rascunho, mesmo de um quiz publicado", async () => {
    const quiz = await criarQuiz();
    await publicar(quiz);

    const { dados } = await cliente.post(`/api/quizzes/${quiz.id}/copia`);
    assert.equal(dados.quiz.situacao, "rascunho");
  });
});

/** Espera as triagens em segundo plano terminarem (com o falso, é instantâneo). */
/** A leitura da contestação pela IA também roda em segundo plano. */
async function esperarContestacoes() {
  for (let i = 0; i < 50; i++) {
    const { rows } = await pool.query("SELECT 1 FROM contestacoes WHERE analise = 'pendente'");
    if (rows.length === 0) return;
    await new Promise((resolver) => setTimeout(resolver, 20));
  }
}

async function esperarTriagens() {
  for (let i = 0; i < 50; i++) {
    const { rows } = await pool.query("SELECT 1 FROM denuncias WHERE triagem = 'pendente'");
    if (rows.length === 0) return;
    await new Promise((resolver) => setTimeout(resolver, 20));
  }
}

describe("denúncias", () => {
  it("exige conta", async () => {
    const quiz = await criarQuiz();
    await publicar(quiz);

    cliente.esquecerCookie();
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, { motivo: "ofensivo" });

    assert.equal(resposta.status, 401);
  });

  it("não deixa denunciar o próprio quiz", async () => {
    const quiz = await criarQuiz();
    await publicar(quiz);

    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, { motivo: "ofensivo" });
    assert.equal(resposta.status, 400);
  });

  it("recusa motivo fora da lista", async () => {
    const quiz = await criarQuiz();
    await publicar(quiz);

    await novaConta("Leitora");
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, { motivo: "não gostei" });

    assert.equal(resposta.status, 400);
  });

  it("uma denúncia aberta por pessoa", async () => {
    // Sem isso, uma pessoa sozinha tiraria qualquer quiz do ar.
    const quiz = await criarQuiz();
    await publicar(quiz);

    await novaConta("Insistente");
    const primeira = await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, { motivo: "ofensivo" });
    const segunda = await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, { motivo: "ofensivo" });

    assert.equal(primeira.status, 201);
    assert.equal(segunda.status, 409);

    // Continua no ar: uma pessoa não basta.
    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes.length, 1);
  });

  it(`${LIMITE_DENUNCIAS} pessoas diferentes tiram o quiz do ar`, async () => {
    const quiz = await criarQuiz();
    await publicar(quiz);

    for (let i = 1; i <= LIMITE_DENUNCIAS; i++) {
      await novaConta(`Pessoa${i}`);
      const resposta = await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, {
        motivo: "ofensivo",
        detalhe: "a pergunta 3 tem um xingamento"
      });
      assert.equal(resposta.status, 201);
    }

    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes.length, 0);
  });

  it("denúncia de gabarito errado que a segunda verificação não confirma fica em dúvida", async () => {
    const quiz = await criarQuiz();
    await publicar(quiz);

    await novaConta("Desconfiada");
    await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, {
      motivo: "outro",
      detalhe: "a resposta da pergunta 1 está errada [gabarito]"
    });
    await esperarTriagens();

    const { rows } = await pool.query(
      "SELECT triagem, triagem_motivo, recado FROM denuncias WHERE quiz_id = $1",
      [quiz.id]
    );
    assert.equal(rows[0].triagem, "duvida");
    assert.match(rows[0].triagem_motivo, /não confirmou/);
    assert.equal(rows[0].recado, null);
  });

  it("a IA arquiva denúncia que não aponta violação: não entra na fila nem tira do ar", async () => {
    const quiz = await criarQuiz();
    await publicar(quiz);
    const donoCookie = cliente.cookieAtual;

    // Mesmo com três pessoas: "é pegadinha" não derruba quiz.
    for (let i = 1; i <= LIMITE_DENUNCIAS; i++) {
      await novaConta(`Chateada${i}`);
      const resposta = await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, {
        motivo: "outro",
        detalhe: "a pergunta 3 é pegadinha [arquivar]"
      });
      assert.equal(resposta.status, 201);
      assert.equal(resposta.dados.denuncia.arquivada, true);
      assert.ok(resposta.dados.denuncia.motivo);
    }

    const { dados } = await cliente.get("/api/quizzes");
    assert.equal(dados.quizzes.length, 1);

    cliente.definirCookie(donoCookie);
    await pool.query("UPDATE usuarios SET admin = TRUE WHERE email = 'dono@exemplo.com'");
    const { dados: fila } = await cliente.get("/api/moderacao/fila");
    assert.equal(fila.fila.length, 0);

    // Fica o registro, já resolvido.
    await esperarTriagens();
    const { rows } = await pool.query("SELECT triagem, resolvida_em FROM denuncias WHERE quiz_id = $1", [quiz.id]);
    assert.equal(rows.length, LIMITE_DENUNCIAS);
    assert.ok(rows.every((r) => r.triagem === "arquivada" && r.resolvida_em));
  });

  it("quiz tirado do ar volta sozinho se as denúncias forem arquivadas depois", async () => {
    // Denúncias que a IA não conseguiu ler na hora contam (sem-ia), e
    // três tiram o quiz do ar. Lidas depois e arquivadas, ele volta.
    const quiz = await criarQuiz();
    await publicar(quiz);

    const ids = [];
    for (let i = 1; i <= LIMITE_DENUNCIAS; i++) {
      await novaConta(`Depois${i}`);
      const { rows } = await pool.query(
        `INSERT INTO denuncias (quiz_id, usuario_id, motivo, detalhe, triagem)
         SELECT $1, id, 'outro', 'resposta errada [arquivar]', 'sem-ia' FROM usuarios WHERE email = $2
         RETURNING id`,
        [quiz.id, `depois${i}@exemplo.com`]
      );
      ids.push(rows[0].id);
    }
    await pool.query(
      "UPDATE quizzes SET situacao = 'revisao', moderacao_por = 'denuncias' WHERE id = $1",
      [quiz.id]
    );

    const { triarEmSegundoPlano } = await import("../../src/servicos/moderacao.js");
    for (const id of ids) await triarEmSegundoPlano(id);

    const { rows } = await pool.query("SELECT situacao FROM quizzes WHERE id = $1", [quiz.id]);
    assert.equal(rows[0].situacao, "publicado");
  });

  it("denúncia que procede entra na fila com a nota da IA e a pergunta apontada", async () => {
    const quiz = await criarQuiz();
    await publicar(quiz);
    const donoCookie = cliente.cookieAtual;

    await novaConta("Atenta");
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, {
      motivo: "ofensivo",
      detalhe: "a primeira pergunta xinga"
    });
    assert.equal(resposta.dados.denuncia.arquivada, false);

    cliente.definirCookie(donoCookie);
    await pool.query("UPDATE usuarios SET admin = TRUE WHERE email = 'dono@exemplo.com'");
    const { dados } = await cliente.get("/api/moderacao/fila");

    const item = dados.fila[0];
    assert.equal(item.denuncias[0].triagem, "procede");
    assert.ok(item.denuncias[0].triagem_motivo);
    assert.ok(item.sugestao);
    // O recado ao autor já vem escrito, para o administrador só enviar.
    assert.ok(item.recado);
    // O falso aponta a pergunta 1.
    assert.equal(item.perguntas.filter((p) => p.suspeita).length, 1);
  });

  it("rascunho não pode ser denunciado (para os outros, ele não existe)", async () => {
    const quiz = await criarQuiz();

    await novaConta("Leitor");
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, { motivo: "ofensivo" });

    assert.equal(resposta.status, 404);
  });
});

describe("termos que envelhecem", () => {
  it("não envia ao catálogo um título com “hoje”, e explica o que trocar", async () => {
    const quiz = await criarQuiz("Seleção brasileira de hoje");
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);

    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, /“hoje”/);
    assert.match(resposta.dados.erro, new RegExp(`em ${new Date().getFullYear()}`));

    const { rows } = await pool.query("SELECT situacao FROM quizzes WHERE id = $1", [quiz.id]);
    assert.equal(rows[0].situacao, "rascunho");
  });

  it("vale também para a descrição, sem ligar para maiúscula ou acento", async () => {
    const quiz = await criarQuiz("Seleção brasileira");
    await cliente.patch(`/api/quizzes/${quiz.id}`, { descricao: "Quem joga ATUALMENTE na seleção?" });

    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, /A descrição/);
  });

  it("com uma data no lugar, vai normalmente", async () => {
    const quiz = await criarQuiz("Seleção brasileira em 2026");
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    assert.equal(resposta.status, 200);
    assert.equal(resposta.dados.quiz.situacao, "publicado");
  });

  it("palavra que só contém o termo não conta (“agorafobia”, “hojerizado”)", async () => {
    const quiz = await criarQuiz("Fobias: da agorafobia à aracnofobia");
    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    assert.equal(resposta.status, 200);
  });
});

describe("fila do administrador", () => {
  async function virarAdmin() {
    await pool.query("UPDATE usuarios SET admin = TRUE WHERE email = 'dono@exemplo.com'");
  }

  it("só administrador vê a fila", async () => {
    const resposta = await cliente.get("/api/moderacao/fila");
    assert.equal(resposta.status, 403);
  });

  it("o que a IA não teve certeza aparece na fila, com o conteúdo inteiro", async () => {
    const quiz = await criarQuiz("Na dúvida [revisar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    await virarAdmin();

    const { dados } = await cliente.get("/api/moderacao/fila");

    assert.equal(dados.fila.length, 1);
    assert.equal(dados.fila[0].situacao, "revisao");
    assert.equal(dados.fila[0].perguntas.length, MIN_PERGUNTAS);
    assert.ok(dados.fila[0].perguntas[0].alternativas.some((a) => a.correta));
  });

  it("publicar pela fila põe no catálogo e encerra as denúncias", async () => {
    const quiz = await criarQuiz("Denunciado sem razão");
    await publicar(quiz);
    const donoCookie = cliente.cookieAtual;

    for (let i = 1; i <= LIMITE_DENUNCIAS; i++) {
      await novaConta(`Exagerada${i}`);
      await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, { motivo: "outro" });
    }

    cliente.definirCookie(donoCookie);
    await virarAdmin();

    const { dados: fila } = await cliente.get("/api/moderacao/fila");
    const item = fila.fila.find((q) => q.id === quiz.id);
    assert.equal(item.denuncias.length, LIMITE_DENUNCIAS);

    const decisao = await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "publicar",
      versao: item.versao
    });
    assert.equal(decisao.status, 200);

    const { dados: catalogo } = await cliente.get("/api/quizzes");
    assert.equal(catalogo.quizzes.length, 1);

    const { dados: depois } = await cliente.get("/api/moderacao/fila");
    assert.equal(depois.fila.length, 0);
  });

  it("um quiz que só envelheceu volta ao catálogo com o título datado", async () => {
    // "de hoje" envelhece: a IA propõe datar o título, e o
    // administrador renomeia ao devolver, sem mudar resposta nenhuma.
    // Publicado em 2024, antes da trava de "hoje" no envio.
    const quiz = await criarQuiz("Seleção");
    await publicar(quiz);
    await pool.query(
      "UPDATE quizzes SET titulo = 'Seleção de hoje', criado_em = '2024-08-20' WHERE id = $1",
      [quiz.id]
    );
    const donoCookie = cliente.cookieAtual;

    for (let i = 1; i <= LIMITE_DENUNCIAS; i++) {
      await novaConta(`Atenta${i}`);
      await cliente.post(`/api/quizzes/${quiz.id}/denuncias`, {
        motivo: "outro",
        detalhe: "o técnico mudou [datado]"
      });
    }
    await esperarTriagens();

    cliente.definirCookie(donoCookie);
    await virarAdmin();
    const { dados: fila } = await cliente.get("/api/moderacao/fila");
    const item = fila.fila.find((q) => q.id === quiz.id);
    assert.equal(item.titulo_sugerido, "Seleção de hoje em 2024");

    const decisao = await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "publicar",
      versao: item.versao,
      titulo: "Seleção brasileira em 2024"
    });
    assert.equal(decisao.status, 200);
    assert.equal(decisao.dados.quiz.titulo, "Seleção brasileira em 2024");

    const { dados: catalogo } = await cliente.get("/api/quizzes");
    assert.equal(catalogo.quizzes.find((q) => q.id === quiz.id)?.titulo, "Seleção brasileira em 2024");

    // O autor fica sabendo, já com o nome novo.
    const { dados: avisos } = await cliente.get("/api/notificacoes");
    const devolvido = avisos.notificacoes.find((n) => n.tipo === "devolvido");
    assert.equal(devolvido.quiz_titulo, "Seleção brasileira em 2024");
    assert.match(devolvido.mensagem, /Seleção brasileira em 2024/);
  });

  it("renomear pela fila não aceita um título que envelhece", async () => {
    const quiz = await criarQuiz("Na dúvida [revisar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    await virarAdmin();
    const { dados } = await cliente.get("/api/moderacao/fila");

    const resposta = await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "publicar", versao: dados.fila[0].versao, titulo: "Os campeões atuais"
    });
    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, /envelhece/);
  });

  it("renomear pela fila exige um título válido e não vale para recusar", async () => {
    const quiz = await criarQuiz("Na dúvida [revisar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    await virarAdmin();
    const { dados } = await cliente.get("/api/moderacao/fila");

    const vazio = await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "publicar", versao: dados.fila[0].versao, titulo: "   "
    });
    assert.equal(vazio.status, 400);

    const recusa = await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "recusar", versao: dados.fila[0].versao, motivo: "Não segue as regras.", titulo: "Outro nome"
    });
    assert.equal(recusa.status, 200);
    const { rows } = await pool.query("SELECT titulo FROM quizzes WHERE id = $1", [quiz.id]);
    assert.equal(rows[0].titulo, "Na dúvida [revisar]");
  });

  it("recusar exige dizer o motivo ao autor", async () => {
    const quiz = await criarQuiz("Na dúvida [revisar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    await virarAdmin();

    const { dados } = await cliente.get("/api/moderacao/fila");
    const resposta = await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "recusar",
      versao: dados.fila[0].versao
    });

    assert.equal(resposta.status, 400);
  });

  it("recusa por gabarito que a segunda verificação não confirma vira revisão", async () => {
    // O autor marcou a certa (Brasília); a primeira leitura disse que
    // estava errada, a segunda (às cegas) concordou com o autor.
    const { dados: criado } = await cliente.post("/api/quizzes", {
      titulo: "Capitais",
      perguntas: completar([pergunta("Qual a capital do Brasil? [gabarito]")])
    });
    const resposta = await cliente.post(`/api/quizzes/${criado.quiz.id}/publicar`);
    assert.equal(resposta.dados.quiz.situacao, "revisao");
    assert.match(resposta.dados.quiz.moderacao_motivo, /não conseguiu confirmar/);

    await virarAdmin();
    const { dados } = await cliente.get("/api/moderacao/fila");
    assert.match(dados.fila[0].sugestao, /segunda verificação/);
    assert.match(dados.fila[0].recado, /gabarito está certo/);
    assert.equal(dados.fila[0].perguntas.filter((p) => p.suspeita).length, 1);
  });

  it("recusa por gabarito confirmada pela segunda verificação vale", async () => {
    // Agora o autor marcou a errada (São Paulo), e a segunda leitura
    // às cegas também discorda dele: recusado.
    const errada = pergunta("Qual a capital do Brasil? [gabarito]");
    errada.alternativas = errada.alternativas.map((a) => ({ ...a, correta: a.texto === "São Paulo" }));
    const { dados: criado } = await cliente.post("/api/quizzes", {
      titulo: "Capitais",
      perguntas: completar([errada])
    });
    const resposta = await cliente.post(`/api/quizzes/${criado.quiz.id}/publicar`);
    assert.equal(resposta.dados.quiz.situacao, "recusado");
  });

  it("a análise que manda revisar deixa sugestão e aponta a pergunta", async () => {
    const { dados: criado } = await cliente.post("/api/quizzes", {
      titulo: "Gabarito duvidoso",
      perguntas: completar([pergunta("Esta aqui [revisar]")])
    });
    await cliente.post(`/api/quizzes/${criado.quiz.id}/publicar`);
    await virarAdmin();

    const { dados } = await cliente.get("/api/moderacao/fila");
    const item = dados.fila[0];

    assert.ok(item.sugestao);
    assert.ok(item.recado);
    const apontadas = item.perguntas.filter((p) => p.suspeita);
    assert.deepEqual(apontadas.map((p) => p.enunciado), ["Esta aqui [revisar]"]);
  });

  it("o administrador remove uma pergunta e publica o resto", async () => {
    const { dados: criado } = await cliente.post("/api/quizzes", {
      titulo: "Uma pergunta ruim",
      perguntas: completar([pergunta("Ofensiva [revisar]")], MIN_PERGUNTAS + 1)
    });
    const id = criado.quiz.id;
    await cliente.post(`/api/quizzes/${id}/publicar`);
    await virarAdmin();

    const { dados } = await cliente.get("/api/moderacao/fila");
    const item = dados.fila[0];
    const ruim = item.perguntas.find((p) => p.suspeita);

    const remocao = await cliente.delete(`/api/moderacao/${id}/perguntas/${ruim.id}`, { versao: item.versao });
    assert.equal(remocao.status, 200);
    assert.equal(remocao.dados.quiz.ativas, MIN_PERGUNTAS);
    assert.equal(remocao.dados.quiz.versao, item.versao + 1);

    // A versão antiga já não vale: quem decide é quem viu a nova.
    const velha = await cliente.post(`/api/moderacao/${id}`, { decisao: "publicar", versao: item.versao });
    assert.equal(velha.status, 409);

    const decisao = await cliente.post(`/api/moderacao/${id}`, { decisao: "publicar", versao: remocao.dados.quiz.versao });
    assert.equal(decisao.status, 200);

    const { dados: publicado } = await cliente.get(`/api/quizzes/${id}`);
    assert.ok(!publicado.quiz.perguntas.some((p) => p.enunciado.includes("Ofensiva")));
  });

  it("publicar abaixo do mínimo de perguntas é recusado", async () => {
    const quiz = await criarQuiz("Na dúvida [revisar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    await virarAdmin();

    const { dados } = await cliente.get("/api/moderacao/fila");
    const item = dados.fila[0];
    const { dados: removida } = await cliente.delete(
      `/api/moderacao/${quiz.id}/perguntas/${item.perguntas[0].id}`,
      { versao: item.versao }
    );

    const decisao = await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "publicar",
      versao: removida.quiz.versao
    });
    assert.equal(decisao.status, 409);
    assert.match(decisao.dados.erro, /mínimo/);
  });

  it("decisão sobre uma versão que o autor já mudou é recusada", async () => {
    // Aprovar o que o administrador leu, não o que entrou depois.
    const quiz = await criarQuiz("Na dúvida [revisar]");
    await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    await virarAdmin();

    const { dados } = await cliente.get("/api/moderacao/fila");
    const versaoLida = dados.fila[0].versao;

    await cliente.put(`/api/quizzes/${quiz.id}/perguntas`, {
      perguntas: completar([pergunta("Mudou depois")])
    });

    const resposta = await cliente.post(`/api/moderacao/${quiz.id}`, {
      decisao: "publicar",
      versao: versaoLida
    });

    assert.equal(resposta.status, 409);
  });
});

describe("capa enviada pelo dono", () => {
  /**
   * Um "PNG" mínimo: a assinatura de 8 bytes que identifica o
   * formato, e o que vier depois. O servidor decide o tipo pelos
   * primeiros bytes, então isto basta para ser aceito como PNG.
   */
  function png(conteudo = "") {
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(16),
      Buffer.from(conteudo)
    ]);
  }

  // O cliente dos testes fala JSON; a capa vai como bytes.
  async function enviarCapa(quizId, bytes, tipo = "image/png") {
    const resposta = await fetch(`${base}/api/quizzes/${quizId}/capa`, {
      method: "PUT",
      headers: { "Content-Type": tipo, Cookie: cliente.cookieAtual ?? "" },
      body: bytes
    });
    return { status: resposta.status, dados: await resposta.json().catch(() => null) };
  }

  async function baixarCapa(url) {
    const resposta = await fetch(base + url, { headers: { Cookie: cliente.cookieAtual ?? "" } });
    return { status: resposta.status, tipo: resposta.headers.get("content-type"), bytes: Buffer.from(await resposta.arrayBuffer()) };
  }

  it("o dono envia a capa e ela é servida daqui, com os mesmos bytes", async () => {
    const quiz = await criarQuiz();
    const arquivo = png("minha capa");

    const envio = await enviarCapa(quiz.id, arquivo);
    assert.equal(envio.status, 200);

    const { dados } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.match(dados.quiz.imagem_url, new RegExp(`^/api/quizzes/${quiz.id}/capa\\?v=\\d+$`));

    const capa = await baixarCapa(dados.quiz.imagem_url);
    assert.equal(capa.status, 200);
    assert.equal(capa.tipo, "image/png");
    assert.ok(capa.bytes.equals(arquivo));
  });

  it("capa de rascunho é só do dono; publicada é de todo mundo", async () => {
    const quiz = await criarQuiz();
    await enviarCapa(quiz.id, png());
    const url = `/api/quizzes/${quiz.id}/capa`;
    const donoCookie = cliente.cookieAtual;

    cliente.esquecerCookie();
    assert.equal((await baixarCapa(url)).status, 404);

    cliente.definirCookie(donoCookie);
    await publicar(quiz);

    cliente.esquecerCookie();
    assert.equal((await baixarCapa(url)).status, 200);
  });

  it("recusa o que não é imagem, mesmo dizendo que é", async () => {
    // O Content-Type é o que o cliente DIZ que mandou. Quem decide é
    // o começo do arquivo.
    const quiz = await criarQuiz();

    const html = Buffer.from("<html><script>alert(1)</script></html>");
    const resposta = await enviarCapa(quiz.id, html, "image/png");

    assert.equal(resposta.status, 400);
    assert.match(resposta.dados.erro, /não é uma imagem/);
  });

  it("recusa SVG", async () => {
    // SVG é texto que pode carregar script.
    const quiz = await criarQuiz();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

    const resposta = await enviarCapa(quiz.id, svg, "image/svg+xml");
    assert.equal(resposta.status, 400);
  });

  it("recusa arquivo acima do limite, com 413 e não com erro interno", async () => {
    const quiz = await criarQuiz();
    const grande = png("x".repeat(1024 * 1024 + 10));

    const resposta = await enviarCapa(quiz.id, grande);
    assert.equal(resposta.status, 413);
  });

  it("perguntas certas com capa imprópria: recusado", async () => {
    // A capa vai para a IA junto com o texto. Aprovar as perguntas e
    // deixar passar a imagem seria o pior caso: a capa é a primeira
    // coisa que todo mundo vê.
    const quiz = await criarQuiz("Perguntas impecáveis");
    await enviarCapa(quiz.id, png("[recusar]"));

    const resposta = await cliente.post(`/api/quizzes/${quiz.id}/publicar`);
    assert.equal(resposta.dados.quiz.situacao, "recusado");
    assert.match(resposta.dados.quiz.moderacao_motivo, /[Cc]apa/);
  });

  it("trocar a capa de um quiz publicado não é permitido", async () => {
    // A capa aprovada é a capa servida. Trocar depois seria o mesmo
    // buraco do endereço externo, só que por dentro.
    const quiz = await criarQuiz();
    await enviarCapa(quiz.id, png("aprovada"));
    await publicar(quiz);

    const troca = await enviarCapa(quiz.id, png("trocada às escondidas"));
    assert.equal(troca.status, 409);

    const remocao = await fetch(`${base}/api/quizzes/${quiz.id}/capa`, {
      method: "DELETE",
      headers: { Cookie: cliente.cookieAtual }
    });
    assert.equal(remocao.status, 409);
  });

  it("trocar a capa durante a análise invalida a aprovação", async () => {
    const quiz = await criarQuiz();
    await enviarCapa(quiz.id, png("inocente"));

    const lido = await carregarParaModeracao(quiz.id);
    await enviarCapa(quiz.id, png("trocada"));

    const resultado = await analisarComIA(lido);
    assert.equal(resultado.mudou, true);
  });

  it("a cópia leva a capa junto", async () => {
    const quiz = await criarQuiz();
    const arquivo = png("vai junto");
    await enviarCapa(quiz.id, arquivo);
    await publicar(quiz);

    const { dados } = await cliente.post(`/api/quizzes/${quiz.id}/copia`);
    const { dados: copia } = await cliente.get(`/api/quizzes/${dados.quiz.id}`);

    const capa = await baixarCapa(copia.quiz.imagem_url);
    assert.ok(capa.bytes.equals(arquivo));
  });

  it("só o dono envia capa", async () => {
    const quiz = await criarQuiz();

    await novaConta("Vizinha");
    const resposta = await enviarCapa(quiz.id, png());

    assert.equal(resposta.status, 404);
  });
});

describe("perfil público do autor", () => {
  it("mostra nome e números, e nunca o e-mail", async () => {
    const quiz = await criarQuiz("Do autor");
    await publicar(quiz);

    const { dados: lido } = await cliente.get(`/api/quizzes/${quiz.id}`);
    const autorId = lido.quiz.autor_id;

    cliente.esquecerCookie();
    const { status, dados } = await cliente.get(`/api/usuarios/${autorId}`);

    assert.equal(status, 200);
    assert.equal(dados.usuario.nome, "Apresentador");
    assert.equal(dados.usuario.quizzes, 1);
    assert.ok(!("email" in dados.usuario), "o e-mail vazou no perfil público");
  });

  it("só o que está no catálogo: rascunho não conta nem aparece", async () => {
    const publicado = await criarQuiz("Publicado");
    await publicar(publicado);
    await criarQuiz("Rascunho escondido");

    const { dados: lido } = await cliente.get(`/api/quizzes/${publicado.id}`);
    const autorId = lido.quiz.autor_id;

    cliente.esquecerCookie();
    const { dados: perfil } = await cliente.get(`/api/usuarios/${autorId}`);
    const { dados: lista } = await cliente.get(`/api/quizzes?autor=${autorId}`);

    assert.equal(perfil.usuario.quizzes, 1);
    assert.deepEqual(lista.quizzes.map((q) => q.titulo), ["Publicado"]);
  });

  it("?autor= de uma pessoa não traz o quiz de outra", async () => {
    await publicar(await criarQuiz("Da primeira"));

    await novaConta("Segunda");
    const meu = await criarQuiz("Da segunda");
    await publicar(meu);

    const { dados: lido } = await cliente.get(`/api/quizzes/${meu.id}`);
    const { dados } = await cliente.get(`/api/quizzes?autor=${lido.quiz.autor_id}`);

    assert.deepEqual(dados.quizzes.map((q) => q.titulo), ["Da segunda"]);
  });

  it("pessoa que não existe dá 404", async () => {
    const { status } = await cliente.get("/api/usuarios/999999");
    assert.equal(status, 404);
  });
});

describe("foto de perfil", () => {
  const png = (conteudo = "") => Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(16),
    Buffer.from(conteudo)
  ]);

  async function enviarFoto(bytes, tipo = "image/png") {
    const resposta = await fetch(`${base}/api/usuarios/eu/foto`, {
      method: "PUT",
      headers: { "Content-Type": tipo, Cookie: cliente.cookieAtual ?? "" },
      body: bytes
    });
    return { status: resposta.status, dados: await resposta.json().catch(() => null) };
  }

  it("aprovada, aparece no /eu, no catálogo e é servida para qualquer um", async () => {
    const arquivo = png("minha foto");
    const envio = await enviarFoto(arquivo);
    assert.equal(envio.status, 200);

    const { dados: eu } = await cliente.get("/api/usuarios/eu");
    assert.equal(eu.usuario.foto, envio.dados.foto);

    await publicar(await criarQuiz("Com autor de foto"));
    const { dados: catalogo } = await cliente.get("/api/quizzes");
    assert.equal(catalogo.quizzes[0].autor_foto, envio.dados.foto);

    cliente.esquecerCookie();
    const resposta = await fetch(base + envio.dados.foto);
    assert.equal(resposta.status, 200);
    assert.ok(Buffer.from(await resposta.arrayBuffer()).equals(arquivo));
  });

  it("recusada não é gravada, e a foto anterior continua", async () => {
    const boa = await enviarFoto(png("a boa"));
    const ruim = await enviarFoto(png("[recusar]"));

    assert.equal(ruim.status, 422);
    assert.match(ruim.dados.erro, /não foi aceita/);

    const { dados } = await cliente.get("/api/usuarios/eu");
    assert.equal(dados.usuario.foto, boa.dados.foto);
  });

  it("recusa o que não é imagem e exige conta", async () => {
    const html = await enviarFoto(Buffer.from("<html><script>alert(1)</script></html>"));
    assert.equal(html.status, 400);

    cliente.esquecerCookie();
    const anonimo = await enviarFoto(png());
    assert.equal(anonimo.status, 401);
  });

  it("tirar a foto volta para a inicial", async () => {
    await enviarFoto(png());
    const resposta = await fetch(`${base}/api/usuarios/eu/foto`, {
      method: "DELETE",
      headers: { Cookie: cliente.cookieAtual }
    });
    assert.equal(resposta.status, 204);

    const { dados } = await cliente.get("/api/usuarios/eu");
    assert.equal(dados.usuario.foto, null);
  });

  it("o perfil público traz foto, pontos, vitórias, o quiz mais acessado e a categoria", async () => {
    await enviarFoto(png());
    const quiz = await criarQuiz("O mais acessado");
    await publicar(quiz);
    await cliente.post("/api/salas", { quiz_id: quiz.id });

    const { dados: lido } = await cliente.get(`/api/quizzes/${quiz.id}`);

    cliente.esquecerCookie();
    const { dados } = await cliente.get(`/api/usuarios/${lido.quiz.autor_id}`);

    assert.ok(dados.usuario.foto);
    assert.equal(dados.usuario.pontos, 0);
    assert.equal(dados.usuario.vitorias, 0);
    assert.deepEqual(dados.usuario.quiz_destaque, { id: quiz.id, titulo: "O mais acessado", acessos: 1 });
    assert.equal(dados.usuario.categoria_favorita, "geral");
  });
});

describe("perfil editável", () => {
  const png = (conteudo = "") => Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(16),
    Buffer.from(conteudo)
  ]);

  async function enviarBanner(bytes) {
    const resposta = await fetch(`${base}/api/usuarios/eu/banner`, {
      method: "PUT",
      headers: { "Content-Type": "image/png", Cookie: cliente.cookieAtual ?? "" },
      body: bytes
    });
    return { status: resposta.status, dados: await resposta.json().catch(() => null) };
  }

  it("muda nome, bio e cor, e o perfil público mostra", async () => {
    const resposta = await cliente.patch("/api/usuarios/eu", {
      nome: "Novo Nome",
      bio: "Gosto de quiz de história.",
      cor: "roxo"
    });
    assert.equal(resposta.status, 200);

    const { dados: eu } = await cliente.get("/api/usuarios/eu");
    cliente.esquecerCookie();
    const { dados } = await cliente.get(`/api/usuarios/${eu.usuario.id}`);

    assert.equal(dados.usuario.nome, "Novo Nome");
    assert.equal(dados.usuario.bio, "Gosto de quiz de história.");
    assert.equal(dados.usuario.cor, "roxo");
  });

  it("nome ou bio impróprios não são gravados", async () => {
    const resposta = await cliente.patch("/api/usuarios/eu", { bio: "olá [recusar]" });
    assert.equal(resposta.status, 422);

    const { dados } = await cliente.get("/api/usuarios/eu");
    assert.equal(dados.usuario.bio, null);
  });

  it("recusa cor fora da lista e bio longa demais", async () => {
    assert.equal((await cliente.patch("/api/usuarios/eu", { cor: "#ff00ff" })).status, 400);
    assert.equal((await cliente.patch("/api/usuarios/eu", { bio: "x".repeat(201) })).status, 400);
  });

  it("o banner aprovado é servido; o recusado não troca o anterior", async () => {
    const bom = await enviarBanner(png("fundo"));
    assert.equal(bom.status, 200);

    const ruim = await enviarBanner(png("[recusar]"));
    assert.equal(ruim.status, 422);

    const { dados } = await cliente.get("/api/usuarios/eu");
    assert.equal(dados.usuario.banner, bom.dados.banner);

    cliente.esquecerCookie();
    const servido = await fetch(base + bom.dados.banner);
    assert.equal(servido.status, 200);
  });
});

describe("tema do quiz", () => {
  async function criarComTema(tema) {
    const { dados } = await cliente.post("/api/quizzes", {
      titulo: "Ninjas",
      tema,
      perguntas: completar([pergunta("Pergunta inicial")])
    });
    return dados.quiz;
  }

  it("é salvo na criação e não muda mais", async () => {
    const quiz = await criarComTema("Naruto");
    assert.equal(quiz.tema, "Naruto");

    const { dados } = await cliente.patch(`/api/quizzes/${quiz.id}`, { tema: "Futebol" });
    assert.equal(dados.quiz.tema, "Naruto");

    const { dados: lido } = await cliente.get(`/api/quizzes/${quiz.id}`);
    assert.equal(lido.quiz.tema, "Naruto");
  });

  it("quiz sem tema recebe o da primeira geração", async () => {
    const quiz = await criarQuiz();
    assert.equal(quiz.tema, null);

    const { dados } = await cliente.patch(`/api/quizzes/${quiz.id}`, { tema: "Capitais" });
    assert.equal(dados.quiz.tema, "Capitais");
  });

  it("gerar para o quiz usa o tema dele, não o do pedido", async () => {
    const quiz = await criarComTema("Naruto");

    const { dados } = await cliente.post("/api/geracao/perguntas", {
      tema: "Futebol",
      quantidade: 2,
      quizId: quiz.id
    });

    // O provedor falso escreve o tema no enunciado.
    assert.ok(dados.perguntas.every((p) => p.enunciado.includes("Naruto")), JSON.stringify(dados.perguntas));
  });

  it("a cópia herda o tema", async () => {
    const quiz = await criarComTema("Naruto");
    const { dados } = await cliente.post(`/api/quizzes/${quiz.id}/copia`);
    assert.equal(dados.quiz.tema, "Naruto");
  });
});

describe("categoria automática", () => {
  it("a aprovação define a categoria pelo conteúdo, não pela escolha do autor", async () => {
    const { dados } = await cliente.post("/api/quizzes", {
      titulo: "Ninjas",
      categoria: "esportes",
      perguntas: completar([pergunta("[assunto:anime] Quem é o sétimo Hokage?")])
    });

    await publicar(dados.quiz);

    const { dados: lido } = await cliente.get(`/api/quizzes/${dados.quiz.id}`);
    assert.equal(lido.quiz.categoria, "anime");
  });

  it("sem assunto claro, vai para Geral", async () => {
    const { dados } = await cliente.post("/api/quizzes", {
      titulo: "Variados",
      categoria: "games",
      perguntas: completar([pergunta()])
    });

    await publicar(dados.quiz);

    const { dados: lido } = await cliente.get(`/api/quizzes/${dados.quiz.id}`);
    assert.equal(lido.quiz.categoria, "geral");
  });
});

describe("descrição", () => {
  it("recusa descrição maior que o limite, ao criar e ao editar", async () => {
    const longa = "x".repeat(301);

    const criar = await cliente.post("/api/quizzes", { titulo: "Longo", descricao: longa, perguntas: completar([pergunta()]) });
    assert.equal(criar.status, 400);

    const { dados } = await cliente.post("/api/quizzes", {
      titulo: "No limite", descricao: "x".repeat(300), perguntas: completar([pergunta()])
    });
    const editar = await cliente.patch(`/api/quizzes/${dados.quiz.id}`, { descricao: longa });
    assert.equal(editar.status, 400);
  });
});

describe("etiquetas", () => {
  it("a aprovação grava as etiquetas, a principal primeiro, e o catálogo as devolve", async () => {
    const { dados } = await cliente.post("/api/quizzes", {
      titulo: "Fórmula 1",
      perguntas: completar([pergunta("[assunto:esportes] [etiquetas:Corrida,automobilismo,carros] Quem venceu em 1991?")])
    });

    await publicar(dados.quiz);

    const { dados: lido } = await cliente.get(`/api/quizzes/${dados.quiz.id}`);
    assert.equal(lido.quiz.categoria, "esportes");
    assert.deepEqual(lido.quiz.etiquetas, ["corrida", "automobilismo", "carros"]);

    const { dados: catalogo } = await cliente.get("/api/quizzes");
    const noCatalogo = catalogo.quizzes.find((q) => q.id === dados.quiz.id);
    assert.equal(noCatalogo.etiquetas[0], "corrida");
  });

  it("quiz sem etiqueta fica com a lista vazia (a capa mostra a categoria)", async () => {
    const { dados } = await cliente.post("/api/quizzes", { titulo: "Sem etiqueta", perguntas: completar([pergunta()]) });
    await publicar(dados.quiz);

    const { dados: lido } = await cliente.get(`/api/quizzes/${dados.quiz.id}`);
    assert.deepEqual(lido.quiz.etiquetas, []);
  });

  it("o autor não escolhe as etiquetas: o que ele manda é ignorado", async () => {
    const { dados } = await cliente.post("/api/quizzes", {
      titulo: "Tentativa",
      etiquetas: ["popular", "melhor quiz"],
      perguntas: completar([pergunta()])
    });

    const { dados: lido } = await cliente.get(`/api/quizzes/${dados.quiz.id}`);
    assert.deepEqual(lido.quiz.etiquetas, []);
  });
});

describe("recuperar senha", () => {
  /** Pede o link e devolve o token que o servidor escreveu no log. */
  async function pedirLink(email) {
    const original = console.log;
    let escrito = "";
    console.log = (...partes) => { escrito += partes.join(" "); };
    try {
      const resposta = await cliente.post("/api/senhas/esqueci", { email });
      return { resposta, token: escrito.match(/token=([\w-]+)/)?.[1] ?? null };
    } finally {
      console.log = original;
    }
  }

  it("o link troca a senha, vale uma vez só e derruba as sessões antigas", async () => {
    const { resposta, token } = await pedirLink("dono@exemplo.com");
    assert.equal(resposta.status, 200);
    assert.ok(token);

    const troca = await cliente.post("/api/senhas/redefinir", { token, senha: "senha-nova-boa" });
    assert.equal(troca.status, 200);

    // A sessão que estava aberta com a senha antiga caiu.
    assert.equal((await cliente.get("/api/usuarios/eu")).status, 401);

    // O mesmo link não serve de novo.
    const repetida = await cliente.post("/api/senhas/redefinir", { token, senha: "outra-senha-boa" });
    assert.equal(repetida.status, 400);

    cliente.esquecerCookie();
    const antiga = await cliente.post("/api/sessoes", { email: "dono@exemplo.com", senha: "uma-senha-boa" });
    assert.equal(antiga.status, 401);
    const nova = await cliente.post("/api/sessoes", { email: "dono@exemplo.com", senha: "senha-nova-boa" });
    assert.equal(nova.status, 201);
  });

  it("e-mail sem conta recebe a mesma resposta, e nenhum link é gerado", async () => {
    const existente = await pedirLink("dono@exemplo.com");
    const inexistente = await pedirLink("ninguem@exemplo.com");

    assert.equal(inexistente.resposta.status, 200);
    assert.deepEqual(inexistente.resposta.dados, existente.resposta.dados);
    assert.equal(inexistente.token, null);
  });

  it("recusa token inventado e senha fraca", async () => {
    const inventado = await cliente.post("/api/senhas/redefinir", { token: "x".repeat(43), senha: "senha-nova-boa" });
    assert.equal(inventado.status, 400);

    const { token } = await pedirLink("dono@exemplo.com");
    const fraca = await cliente.post("/api/senhas/redefinir", { token, senha: "123" });
    assert.equal(fraca.status, 400);
  });
});

describe("apagar a conta", () => {
  it("exige a senha certa; com ela, a conta some e a sessão acaba", async () => {
    await criarQuiz("Rascunho");
    const publicado = await criarQuiz("No catálogo");
    await publicar(publicado);

    assert.equal((await cliente.delete("/api/usuarios/eu", { senha: "errada" })).status, 403);
    assert.equal((await cliente.delete("/api/usuarios/eu", {})).status, 400);

    assert.equal((await cliente.delete("/api/usuarios/eu", { senha: "uma-senha-boa" })).status, 204);
    assert.equal((await cliente.get("/api/usuarios/eu")).status, 401);

    cliente.esquecerCookie();
    const login = await cliente.post("/api/sessoes", { email: "dono@exemplo.com", senha: "uma-senha-boa" });
    assert.equal(login.status, 401);

    // O quiz do catálogo fica no site; o rascunho foi junto.
    const { rows } = await pool.query("SELECT titulo FROM quizzes");
    assert.deepEqual(rows, [{ titulo: "No catálogo" }]);
  });
});
