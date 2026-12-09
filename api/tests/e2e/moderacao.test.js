// ============================================================
// Testes de tela da moderação: editor, notificações e fila
//
// Rode com:
//   docker compose --profile teste up -d db-teste redis-teste
//   npx playwright install chromium     (só na primeira vez)
//   npm run test:e2e
//
// O QUE COBRE
//
// As partes da moderação que só existem na tela: o aviso do editor
// enquanto a pessoa digita "hoje", a janela de contestar que abre
// pela notificação, a fila do administrador com as abas, a caixa da
// contestação, a sugestão e o recado que a IA deixa prontos, e o
// campo de título que renomeia o quiz que só envelheceu.
//
// Os testes de integração já provam as regras pelo HTTP. Aqui o
// que se prova é que as telas mostram essas regras e mandam o
// pedido certo — o tipo de defeito que só um navegador pega.
//
// A IA é o provedor falso (ver tests/ajuda/ambiente-teste.js): os
// marcadores [recusar], [gabarito] e [datado] no texto escolhem o
// que ela responde.
// ============================================================

import "../ajuda/ambiente-teste.js"; // precisa vir primeiro — ver o arquivo

import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { chromium } from "playwright";

import { prepararBanco, limpar, encerrarConexoes } from "../ajuda/banco.js";
import { criarCliente, subirServidor } from "../ajuda/servidor.js";
import { pool } from "../../db/pool.js";
import { MIN_PERGUNTAS } from "../../src/util/validacao.js";
import { LIMITE_DENUNCIAS } from "../../src/servicos/moderacao.js";

let servidor;
let base;
let navegador;

// Cada tela aberta num teste: fechadas no fim dele, e qualquer erro
// de JavaScript em qualquer uma derruba o teste.
let contextos = [];
let erros = [];

before(async () => {
  await prepararBanco();
  ({ servidor, base } = await subirServidor());
  navegador = await chromium.launch();
});

beforeEach(async () => {
  await limpar();
  contextos = [];
  erros = [];
});

afterEach(async () => {
  for (const contexto of contextos) await contexto.close();
});

after(async () => {
  await navegador?.close();
  servidor.close();
  await encerrarConexoes();
});

// ------------------------------------------------------------
// Ajuda
// ------------------------------------------------------------

/** Uma conta nova, com o próprio cliente HTTP (cada pessoa, um cookie). */
async function conta(nome, { admin = false } = {}) {
  const cliente = criarCliente(base);
  const email = `${nome.toLowerCase()}@exemplo.com`;
  await cliente.post("/api/usuarios", { nome, email, senha: "uma-senha-boa" });
  if (admin) await pool.query("UPDATE usuarios SET admin = TRUE WHERE email = $1", [email]);
  return cliente;
}

/** Abre uma página já logada como a conta do cliente. */
async function abrir(cliente, caminho) {
  const contexto = await navegador.newContext();
  contextos.push(contexto);

  const cookie = cliente.cookieAtual;
  const corte = cookie.indexOf("=");
  await contexto.addCookies([{ name: cookie.slice(0, corte), value: cookie.slice(corte + 1), url: base }]);

  const pagina = await contexto.newPage();
  // 30 s (o padrão) é muito para um servidor local: quando algo não
  // aparece, falha logo e diz o quê.
  pagina.setDefaultTimeout(10_000);
  pagina.on("pageerror", (erro) => erros.push(`${caminho}: ${erro.message}`));
  await pagina.goto(base + caminho);
  return pagina;
}

/**
 * MIN_PERGUNTAS perguntas; a primeira é a que o teste usa, com a
 * certa (Brasília) na primeira posição — o provedor falso, na
 * segunda verificação, responde sempre a primeira.
 */
function perguntas(primeira = "Qual a capital do Brasil?") {
  return Array.from({ length: MIN_PERGUNTAS }, (_, i) => ({
    enunciado: i === 0 ? primeira : `Pergunta ${i + 1}`,
    segundos: 20,
    alternativas: [
      { texto: "Brasília", correta: true },
      { texto: "São Paulo", correta: false },
      { texto: "Rio de Janeiro", correta: false }
    ]
  }));
}

async function criarQuiz(cliente, titulo, primeira) {
  const { dados } = await cliente.post("/api/quizzes", { titulo, perguntas: perguntas(primeira) });
  return dados.quiz;
}

/** O que a IA faz em segundo plano (com o falso, é instantâneo). */
async function esperarSegundoPlano() {
  for (let i = 0; i < 100; i++) {
    const { rows } = await pool.query(
      `SELECT (SELECT count(*) FROM denuncias WHERE triagem = 'pendente')
            + (SELECT count(*) FROM contestacoes WHERE analise = 'pendente') AS pendentes`
    );
    if (Number(rows[0].pendentes) === 0) return;
    await new Promise((resolver) => setTimeout(resolver, 20));
  }
  throw new Error("a IA em segundo plano não terminou");
}

/** A fila de moderação aberta por cima do catálogo. */
async function abrirFila(admin) {
  const pagina = await abrir(admin, "/index.html?moderacao=1");
  const janela = pagina.locator("dialog.janela-moderacao");
  await janela.waitFor();
  // "Carregando…" sai quando a fila chega.
  await janela.locator(".contagem-fila", { hasText: /esperando decisão|Nada esperando/ }).waitFor();
  return { pagina, janela };
}

async function abaAtiva(janela) {
  return (await janela.locator(".aba-fila.ativa span").first().textContent()).trim();
}

// ------------------------------------------------------------
// Testes
// ------------------------------------------------------------

describe("editor: o que envelhece", () => {
  it("avisa de “hoje” enquanto digita, o envio explica o que trocar, e com a data vai ao catálogo", async () => {
    const autor = await conta("Autora");
    const quiz = await criarQuiz(autor, "Seleção brasileira");
    const ano = new Date().getFullYear();

    const pagina = await abrir(autor, `/editor.html?id=${quiz.id}`);
    const titulo = pagina.locator("#titulo");
    const aviso = pagina.locator("#aviso-envelhece");

    // O título chega pelo fetch: espera ele antes de mexer.
    await pagina.waitForFunction(() => document.getElementById("titulo").value === "Seleção brasileira");
    assert.equal(await aviso.isVisible(), false);

    // Aviso na hora, sem esperar o envio.
    await titulo.fill("Seleção brasileira de hoje");
    await aviso.waitFor();
    assert.match(await aviso.textContent(), new RegExp(`“hoje” no título envelhece.*em ${ano}`));

    // Também na descrição, sem ligar para maiúscula.
    await titulo.fill("Seleção brasileira");
    await aviso.waitFor({ state: "hidden" });
    await pagina.locator("#descricao").fill("Os convocados ATUAIS");
    await aviso.waitFor();
    assert.match(await aviso.textContent(), /“atuais” na descrição/);
    await pagina.locator("#descricao").fill("");

    // O rascunho pode ter "hoje"; o catálogo, não: o servidor recusa
    // e a tela diz por quê.
    await titulo.fill("Seleção brasileira de hoje");
    await pagina.locator("#botao-publicar").click();
    await pagina.locator("#erro", { hasText: "envelhece" }).waitFor();
    const { dados } = await autor.get(`/api/quizzes/${quiz.id}`);
    assert.equal(dados.quiz.situacao, "rascunho");

    // Com uma data no lugar, o aviso some e o envio passa.
    await titulo.fill("Seleção brasileira em 2024");
    await aviso.waitFor({ state: "hidden" });
    await pagina.locator("#botao-publicar").click();
    await pagina.locator("#selo-situacao", { hasText: "No catálogo" }).waitFor();

    // No catálogo, a edição trava — inclusive o ✕ das alternativas,
    // que tirava a certa da tela e pintava outra de verde.
    const xis = pagina.locator(".linha-alternativa button");
    assert.ok((await xis.count()) > 0);
    for (const botao of await xis.all()) assert.equal(await botao.isDisabled(), true);

    assert.deepEqual(erros, []);
  });
});

describe("contestação: da notificação à fila e de volta", () => {
  it("o autor contesta pela notificação, a fila mostra a contestação com a sugestão da IA e a recusa mantida chega ao autor", async () => {
    // ----- Recusado -----
    const autor = await conta("Enzo");
    const quiz = await criarQuiz(autor, "Curiosidades do planeta", "Qual a montanha mais alta do mundo? [recusar]");
    await autor.post(`/api/quizzes/${quiz.id}/publicar`);

    // ----- O autor contesta pela notificação -----
    const notificacoes = await abrir(autor, "/notificacoes.html");
    const recusa = notificacoes.locator("li.tipo-recusado");
    await recusa.waitFor();
    await recusa.getByRole("button", { name: "Contestar decisão" }).click();

    const dialogo = notificacoes.locator("dialog.janela-contestar");
    await dialogo.waitFor();
    // A recusa a que ele responde, e o convite a explicar o que quis dizer.
    assert.match(await dialogo.locator(".recusa-citada").textContent(), /Conteúdo impróprio/);
    assert.match(await dialogo.locator("label").textContent(), /o que você quis dizer\?/);

    // Curta demais: o servidor recusa e a janela continua aberta, com o erro.
    await dialogo.locator("textarea").fill("Não.");
    await dialogo.getByRole("button", { name: "Enviar contestação" }).click();
    await dialogo.locator(".erro:not(.escondido)").waitFor();

    const explicacao = "Na pergunta 4 eu quis dizer a altura a partir do nível do mar: aí é o Everest.";
    await dialogo.locator("textarea").fill(explicacao);
    assert.equal(await dialogo.locator(".contador-contestacao").textContent(), `${explicacao.length}/600`);
    await dialogo.getByRole("button", { name: "Enviar contestação" }).click();
    await dialogo.waitFor({ state: "detached" });

    // A lista se atualiza: a contestação enviada, esperando o moderador.
    const enviada = notificacoes.locator("li.tipo-contestacao-enviada");
    await enviada.waitFor();
    assert.match(await enviada.textContent(), /Aguardando o moderador/);
    // Já contestou esta versão: o botão some da recusa.
    assert.equal(await recusa.getByRole("button", { name: "Contestar decisão" }).count(), 0);

    await esperarSegundoPlano();

    // ----- O administrador abre a fila -----
    const admin = await conta("Admin", { admin: true });
    const { janela } = await abrirFila(admin);

    // Abre sozinha na única aba com alguma coisa.
    assert.equal(await abaAtiva(janela), "Contestações");
    assert.equal(await janela.locator('.aba-fila[data-grupo="contestacoes"] .numero-aba').textContent(), "1");

    const item = janela.locator(".item-fila", { hasText: "Curiosidades do planeta" });
    const contestacao = item.locator(".contestacao-moderacao");
    assert.match(await contestacao.textContent(), /nível do mar/);
    assert.match(await contestacao.textContent(), /Recusa anterior: Conteúdo impróprio/);

    // A contestação vem antes da sugestão: a sugestão responde a ela.
    assert.equal(await item.locator(".contestacao-moderacao + .sugestao-ia").count(), 1,
      "a caixa da contestação deveria vir logo antes da sugestão da IA");
    assert.match(await item.locator(".sugestao-ia").textContent(), /Manter a recusa/);

    // O recado já vem escrito pela IA, de acordo com a sugestão.
    const recado = item.locator("textarea");
    assert.match(await recado.inputValue(), /Mantivemos a recusa/);
    assert.match(await item.locator(".acoes-moderacao").textContent(), /escrito pela IA/);

    // Os botões têm o nome do que fazem nesta aba.
    await item.getByRole("button", { name: "Aceitar e publicar" }).waitFor();
    await recado.fill("Entendemos, mas quem joga só vê a pergunta: escreva “a partir do nível do mar” e envie de novo.");
    await item.getByRole("button", { name: "Manter a recusa" }).click();

    await item.waitFor({ state: "detached" });
    await janela.locator(".vazio:not(.escondido)").waitFor();
    assert.equal(await janela.locator(".contagem-fila").textContent(), "Nada esperando decisão.");

    // ----- A resposta chega ao autor -----
    await notificacoes.reload();
    const negada = notificacoes.locator("li.tipo-contestacao-negada");
    await negada.waitFor();
    assert.match(await negada.textContent(), /Contestação negada: “Curiosidades do planeta” continua recusado/);
    assert.match(await negada.locator(".recado-notificacao").textContent(), /a partir do nível do mar/);
    await negada.getByRole("link", { name: "Editar e enviar de novo" }).waitFor();

    assert.deepEqual(erros, []);
  });
});

describe("fila: tirado do ar que só envelheceu", () => {
  it("o campo de título traz a sugestão da IA, recusa “atuais” e devolve ao catálogo com a data", async () => {
    // Publicado em 2024, antes da trava de "hoje" no envio.
    const autor = await conta("Bruno");
    const quiz = await criarQuiz(autor, "Seleção");
    await autor.post(`/api/quizzes/${quiz.id}/publicar`);
    await pool.query(
      "UPDATE quizzes SET titulo = 'Seleção de hoje', criado_em = '2024-08-20' WHERE id = $1",
      [quiz.id]
    );

    for (let i = 1; i <= LIMITE_DENUNCIAS; i++) {
      const quem = await conta(`Atenta${i}`);
      await quem.post(`/api/quizzes/${quiz.id}/denuncias`, { motivo: "outro", detalhe: "o técnico mudou [datado]" });
    }
    await esperarSegundoPlano();

    const admin = await conta("Admin", { admin: true });
    const { pagina, janela } = await abrirFila(admin);
    assert.equal(await abaAtiva(janela), "Tirados do ar");

    const item = janela.locator(".item-fila", { hasText: "Seleção de hoje" });
    assert.match(await item.locator(".resumo-fila").textContent(), /Fora do ar.*3 denúncias/);
    assert.equal(await item.locator(".nota-triagem.triagem-duvida").count(), LIMITE_DENUNCIAS);

    // A IA propõe datar o título; o campo já vem com a proposta.
    const campo = item.locator(".campo-titulo-moderacao");
    assert.equal(await campo.inputValue(), "Seleção de hoje em 2024");
    assert.match(await item.locator(".acoes-moderacao").textContent(), /sugerido pela IA — era “Seleção de hoje”/);

    // Renomear para outro termo que envelhece: recusado, e o item fica.
    await campo.fill("Os convocados atuais");
    await item.getByRole("button", { name: "Devolver ao catálogo" }).click();
    await item.locator(".erro:not(.escondido)", { hasText: "envelhece" }).waitFor();

    await campo.fill("Seleção brasileira em 2024");
    await item.getByRole("button", { name: "Devolver ao catálogo" }).click();
    await item.waitFor({ state: "detached" });

    // No catálogo, com o nome novo — e as respostas como estavam.
    await pagina.goto(`${base}/index.html`);
    await pagina.locator(".titulo-card", { hasText: "Seleção brasileira em 2024" }).waitFor();
    assert.equal(await pagina.locator(".titulo-card", { hasText: "de hoje" }).count(), 0);

    // O autor fica sabendo, já com o nome novo.
    const notificacoes = await abrir(autor, "/notificacoes.html");
    await notificacoes.locator("li.tipo-devolvido", { hasText: "“Seleção brasileira em 2024” voltou ao catálogo" }).waitFor();

    assert.deepEqual(erros, []);
  });
});

describe("fila: segunda verificação do gabarito", () => {
  it("a recusa por gabarito que a IA não confirmou espera um humano, com a pergunta apontada e o recado pronto", async () => {
    // O autor marcou a certa; a primeira leitura disse que não, a
    // segunda (às cegas) concordou com o autor.
    const autor = await conta("Lara");
    const quiz = await criarQuiz(autor, "Capitais", "Qual a capital do Brasil? [gabarito]");
    const { dados } = await autor.post(`/api/quizzes/${quiz.id}/publicar`);
    assert.equal(dados.quiz.situacao, "revisao");

    // O autor vê que está em revisão, e por quê.
    const editor = await abrir(autor, `/editor.html?id=${quiz.id}`);
    await editor.locator("#selo-situacao", { hasText: "Em revisão" }).waitFor();
    assert.match(await editor.locator("#motivo-situacao").textContent(), /não conseguiu confirmar/);

    // O administrador encontra em "Aguardando aprovação".
    const admin = await conta("Admin", { admin: true });
    const { janela } = await abrirFila(admin);
    assert.equal(await abaAtiva(janela), "Aguardando aprovação");

    const item = janela.locator(".item-fila", { hasText: "Capitais" });
    assert.match(await item.locator(".selo-suspeitas").textContent(), /1 pergunta apontada/);
    assert.match(await item.locator(".sugestao-ia").textContent(), /segunda verificação/);

    const apontada = item.locator(".perguntas-moderacao > li.suspeita");
    assert.equal(await apontada.count(), 1);
    assert.match(await apontada.textContent(), /Qual a capital do Brasil\?.*apontada pela IA.*✓ Brasília/);

    assert.match(await item.locator("textarea").inputValue(), /gabarito está certo/);
    await item.getByRole("button", { name: "Publicar" }).click();
    await item.waitFor({ state: "detached" });

    // O recado da IA chega ao autor junto com a publicação.
    const notificacoes = await abrir(autor, "/notificacoes.html");
    const publicado = notificacoes.locator("li.tipo-publicado");
    await publicado.waitFor();
    assert.match(await publicado.locator(".recado-notificacao").textContent(), /gabarito está certo/);

    assert.deepEqual(erros, []);
  });
});
