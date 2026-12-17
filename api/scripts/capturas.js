// ============================================================
// Tira as capturas de tela do README (docs/capturas/).
//
//   npm run dev              (num terminal, com o catálogo semeado)
//   npm run capturas         (noutro)
//
// Joga uma partida curta de verdade no site local, com a conta de
// demonstração apresentando e três jogadores sem conta, e fotografa
// cada momento. Depois abre a fila de moderação, devolve ao catálogo
// (com o título datado que a IA sugeriu) o quiz que as denúncias
// tiraram do ar e mostra as notificações do autor. Rode de novo
// quando as telas mudarem — de preferência num banco recém-semeado,
// porque a decisão muda a fila.
// ============================================================

import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const BASE = process.env.BASE_CAPTURAS || "http://localhost:3003";
const PASTA = join(dirname(fileURLToPath(import.meta.url)), "../../docs/capturas");

// A conta criada pelo `npm run semear` (ver scripts/semear.js).
const DEMO = { email: "demo@quiz.dev", senha: "demo12345" };

await mkdir(PASTA, { recursive: true });

const navegador = await chromium.launch();
const foto = (pagina, nome) => pagina.screenshot({ path: join(PASTA, nome) });

try {
  // ----- Catálogo, como visitante -----
  const visitante = await navegador.newContext({ viewport: { width: 1280, height: 800 } });
  const catalogo = await visitante.newPage();
  await catalogo.goto(BASE);
  await catalogo.locator("#catalogo .card-quiz").first().waitFor();
  await catalogo.waitForTimeout(800); // capas e fontes
  await foto(catalogo, "catalogo.png");

  // ----- Apresentador -----
  const contextoTelao = await navegador.newContext({ viewport: { width: 1280, height: 800 } });
  const login = await contextoTelao.request.post(`${BASE}/api/sessoes`, { data: DEMO });
  if (!login.ok()) throw new Error("Não consegui entrar com a conta demo. Rodou `npm run semear`?");

  // Um quiz DA demo (?meus=1): só o dono vê o gabarito, que a
  // partida abaixo usa. No catálogo semeado, os outros são de outras contas.
  const { quizzes } = await (await contextoTelao.request.get(`${BASE}/api/quizzes?meus=1`)).json();
  const prontos = quizzes.filter((q) => q.perguntas >= 10 && q.situacao === "publicado");
  const quiz = prontos.find((q) => q.imagem_url) ?? prontos[0];
  if (!quiz) throw new Error("A conta demo não tem quiz publicado com 10 perguntas. Rodou `npm run semear:catalogo`?");

  // O gabarito (o dono vê qual é a correta): enunciado -> resposta.
  const { quiz: completo } = await (await contextoTelao.request.get(`${BASE}/api/quizzes/${quiz.id}`)).json();
  const gabarito = new Map(
    completo.perguntas.map((p) => [p.enunciado.trim(), p.alternativas.find((a) => a.correta)?.texto])
  );

  const telao = await contextoTelao.newPage();

  await telao.goto(`${BASE}/perfil.html`);
  await telao.locator("#meus .card-quiz").first().waitFor();
  await telao.waitForTimeout(600);
  await foto(telao, "perfil.png");

  // A página do quiz, com a janela de abrir a sala aberta: é nela
  // que a partida se monta.
  await telao.goto(`${BASE}/quiz.html?id=${quiz.id}`);
  await telao.locator("#botao-jogar").click();
  await telao.locator("#janela-abrir-sala").waitFor();
  await telao.waitForTimeout(600);
  await foto(telao, "preparar-partida.png");

  // Só apresentar: o telão conduz, e o pódio é dos três jogadores.
  await telao.goto(`${BASE}/index.html?apresentar=${quiz.id}&quantidade=10&segundos=20&so_apresentar=1`);
  await telao.locator("#codigo", { hasText: /^[A-Z0-9]{6}$/ }).waitFor();
  const codigo = (await telao.locator("#codigo").textContent()).trim();

  // ----- Três jogadores, para o pódio ter três degraus -----
  const jogadores = [];
  for (const apelido of ["Ana", "Bruno", "Carla"]) {
    const contexto = await navegador.newContext({ viewport: { width: 390, height: 780 } });
    const pagina = await contexto.newPage();
    await pagina.goto(`${BASE}/jogar.html?codigo=${codigo}`);
    await pagina.locator("#apelido").fill(apelido);
    await pagina.locator("#botao").click();
    await pagina.locator("#tela-espera").waitFor();
    jogadores.push(pagina);
  }

  await telao.locator("#lista li").nth(2).waitFor();
  await telao.waitForTimeout(800); // os nomes entram com animação
  await foto(telao, "sala-de-espera.png");

  await telao.locator("#botao-comecar").click();

  for (let i = 0; i < 10; i++) {
    await jogadores[0].locator("#posicao", { hasText: `Pergunta ${i + 1} de` }).waitFor();

    if (i === 0) {
      // O mouse ficou onde estava o botão "Entrar", em cima de uma
      // alternativa: tirado de lá, nenhuma aparece destacada.
      await jogadores[0].mouse.move(0, 0);
      await foto(jogadores[0], "celular-pergunta.png");
      await foto(telao, "telao-pergunta.png");
    }

    // A Ana sempre acerta (a foto do celular é a dela: "Acertou",
    // com a sequência de acertos); os outros respondem alternativas diferentes, em
    // tempos diferentes, e o placar fica com cara de partida de verdade.
    for (const [n, pagina] of jogadores.entries()) {
      await pagina.waitForTimeout(250 * n);
      if (n === 0) {
        const enunciado = (await pagina.locator("#enunciado").textContent()).trim();
        const certa = gabarito.get(enunciado);
        await pagina.locator("#alternativas li", { hasText: certa }).first().click();
      } else {
        await pagina.locator("#alternativas li").nth((i + n) % 2 === 0 ? 0 : n % 3).click();
      }
    }

    // A partida anda sozinha: cada resultado fica uns segundos na tela
    // e a próxima pergunta abre (depois da última, o pódio).
    await telao.locator("#titulo-resultado", { hasText: `Resultado da pergunta ${i + 1}` }).waitFor();
    if (i === 0) await foto(telao, "telao-resultado.png");
    if (i === 1) {
      // O veredito entra com um pulinho e confete: a foto espera parar.
      await jogadores[0].locator("#cartao-veredito").waitFor();
      await jogadores[0].waitForTimeout(1200);
      await foto(jogadores[0], "celular-resultado.png");
    }
  }

  await telao.locator("#tela-fim").waitFor();
  await telao.waitForTimeout(2600); // o pódio sobe um degrau de cada vez
  await foto(telao, "podio.png");

  // ----- A fila de moderação, como administrador -----
  // Precisa do `npm run semear:catalogo` (que deixa um exemplo em
  // cada aba) e da conta demo como administradora
  // (`npm run admin -- demo@quiz.dev`). A foto é a do quiz tirado do
  // ar por denúncias: mostra a triagem e a sugestão da IA.
  const fila = await contextoTelao.request.get(`${BASE}/api/moderacao/fila`);
  const tirado = fila.ok()
    ? (await fila.json()).fila.find((q) => q.moderacao_por === "denuncias")
    : null;

  if (!tirado) {
    console.log("Sem quiz tirado do ar na fila (rode num banco recém-semeado, com a demo administradora): pulei moderação e notificações.");
  } else {
    const admin = await contextoTelao.newPage();
    await admin.setViewportSize({ width: 1280, height: 900 });
    await admin.goto(`${BASE}/index.html?moderacao=1`);
    await admin.locator(".janela-moderacao .item-fila").first().waitFor();
    await admin.locator('.aba-fila[data-grupo="tirados"]').click();
    // Aberto direto: um clique no resumo fecharia o item se a janela
    // já tivesse aberto ele sozinha.
    await admin.locator('.lista-moderacao[data-grupo="tirados"] .item-fila').first()
      .evaluate((item) => { item.open = true; });
    await admin.waitForTimeout(500);
    await foto(admin, "moderacao.png");

    // ----- O outro lado: o autor recebe a decisão -----
    // O moderador segue a sugestão da IA: o quiz só envelheceu, então
    // volta ao catálogo com o título datado e o recado que ela
    // escreveu. O autor (Bruno, jogador20 no semear:catalogo) abre as
    // notificações.
    const decisao = await contextoTelao.request.post(`${BASE}/api/moderacao/${tirado.id}`, {
      data: {
        decisao: "publicar",
        versao: tirado.versao,
        ...(tirado.titulo_sugerido ? { titulo: tirado.titulo_sugerido } : {}),
        ...(tirado.recado ? { motivo: tirado.recado } : {})
      }
    });
    if (!decisao.ok()) throw new Error(`Não consegui decidir o quiz da fila: ${await decisao.text()}`);

    const contextoAutor = await navegador.newContext({ viewport: { width: 1280, height: 540 } });
    const entrouAutor = await contextoAutor.request.post(`${BASE}/api/sessoes`, {
      data: { email: "jogador20@quiz.dev", senha: DEMO.senha }
    });
    if (!entrouAutor.ok()) throw new Error("Não consegui entrar como jogador20. Rodou `npm run semear:catalogo`?");

    const autor = await contextoAutor.newPage();
    await autor.goto(`${BASE}/notificacoes.html`);
    await autor.locator(".lista-notificacoes .notificacao").first().waitFor();
    await autor.waitForTimeout(500);
    await foto(autor, "notificacoes.png");
  }

  console.log(`Capturas em ${PASTA}`);
} finally {
  await navegador.close();
}
