// ============================================================
// Teste de ponta a ponta: uma partida inteira, pelas TELAS
//
// Rode com:
//   docker compose --profile teste up -d db-teste redis-teste
//   npx playwright install chromium     (só na primeira vez)
//   npm run test:e2e
//
// POR QUE EXISTE
//
// Os testes de integração falam com o servidor direto, por HTTP e
// WebSocket — e passavam todos enquanto a tela do jogador tinha um
// defeito que só deixava responder a PRIMEIRA pergunta de cada
// partida (a lista de alternativas travava e nunca destravava).
// O servidor estava certo; quem errava era o JavaScript da página,
// que nenhum teste abria.
//
// Aqui um navegador de verdade faz o que duas pessoas fariam: uma
// apresenta no telão, a outra digita o código e responde.
// ============================================================

import "../ajuda/ambiente-teste.js"; // precisa vir primeiro — ver o arquivo

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { chromium } from "playwright";

import { prepararBanco, limpar, encerrarConexoes } from "../ajuda/banco.js";
import { criarCliente, subirServidor } from "../ajuda/servidor.js";
import { MIN_PERGUNTAS } from "../../src/util/validacao.js";
import { ritmo } from "../../src/tempo-real/partida.js";

let servidor;
let cliente;
let base;
let navegador;

before(async () => {
  await prepararBanco();
  ({ servidor, cliente, base } = await subirServidor());
  navegador = await chromium.launch();
});

// Cada caso cria as próprias contas e quizzes. Limpar entre eles (o
// Redis junto) também zera os limites por IP: todos os navegadores
// daqui são o mesmo 127.0.0.1, e o sexto cadastro da hora seria
// recusado.
beforeEach(async () => {
  await limpar();
  // A partida anda sozinha: o resultado fica esta pausa na tela. Aqui,
  // o bastante para o navegador conferir o veredito antes da próxima.
  ritmo.pausaResultadoMs = 1500;
});

after(async () => {
  await navegador?.close();
  servidor.close();
  await encerrarConexoes();
});

/** Em toda pergunta a certa é "Certa" — o teste sabe o que clicar. */
function perguntas() {
  return Array.from({ length: MIN_PERGUNTAS }, (_, i) => ({
    enunciado: `Pergunta ${i + 1}`,
    segundos: 10,
    alternativas: [
      { texto: "Certa", correta: true },
      { texto: "Errada", correta: false },
      { texto: "Outra errada", correta: false }
    ]
  }));
}

describe("uma partida pelas telas", () => {
  it("o jogador entra pelo link, responde TODAS as perguntas e vê o pódio", async () => {
    // ----- O apresentador e o quiz, pela API (não é o que está em teste) -----
    await cliente.post("/api/usuarios", { nome: "Apresentador", email: "dono@exemplo.com", senha: "uma-senha-boa" });
    const { dados } = await cliente.post("/api/quizzes", { titulo: "Quiz de teste", perguntas: perguntas() });
    await cliente.post(`/api/quizzes/${dados.quiz.id}/publicar`);

    // ----- Duas pessoas, dois navegadores separados -----
    const contextoTelao = await navegador.newContext();
    const [nome, valor] = cliente.cookieAtual.split("=");
    await contextoTelao.addCookies([{ name: nome, value: valor, url: base }]);
    const telao = await contextoTelao.newPage();

    const contextoCelular = await navegador.newContext({ viewport: { width: 390, height: 800 } });
    const celular = await contextoCelular.newPage();

    // Erro de JavaScript em qualquer das telas derruba o teste.
    const erros = [];
    telao.on("pageerror", (erro) => erros.push(`telão: ${erro.message}`));
    celular.on("pageerror", (erro) => erros.push(`celular: ${erro.message}`));

    // ----- A sala abre, com o código (sem QR: o atalho é o código e o lobby) -----
    // Pela página do quiz, que é por onde o catálogo leva: o botão
    // "Abrir sala" de lá apresenta com todas as perguntas.
    await telao.goto(`${base}/quiz.html?id=${dados.quiz.id}`);
    // O título chega pelo fetch, depois de a página abrir: espera ele.
    await telao.locator("#titulo", { hasText: "Quiz de teste" }).waitFor({ timeout: 5000 });
    assert.equal(await telao.locator("#titulo").textContent(), "Quiz de teste");
    // Só apresentar: quem abre a sala joga por padrão, e aqui o telão
    // só conduz (o teste de quem apresenta e joga é o último).
    await telao.locator("#botao-jogar").click();
    await telao.locator("#so-apresentar").check();
    await telao.locator("#confirmar-abrir-sala").click();
    await telao.locator("#tela-espera").waitFor();
    const codigo = (await telao.locator("#codigo").textContent()).trim();
    assert.match(codigo, /^[A-Z0-9]{6}$/);
    assert.equal(await telao.locator("#qr-sala").count(), 0, "o telão não mostra QR");

    // ----- O jogador digita o código que está no telão -----
    await celular.goto(`${base}/jogar.html`);
    await celular.locator("#codigo").fill(codigo);
    await celular.locator("#apelido").fill("Ana");
    await celular.locator("#botao").click();
    await celular.locator("#tela-espera").waitFor();

    await telao.locator("#lista li", { hasText: "Ana" }).waitFor();
    await telao.locator("#botao-comecar").click();

    // ----- Todas as perguntas: é AQUI que o defeito aparecia, na segunda -----
    for (let i = 0; i < MIN_PERGUNTAS; i++) {
      await celular.locator("#posicao", { hasText: `Pergunta ${i + 1} de ${MIN_PERGUNTAS}` }).waitFor();

      // Uma pelo clique, a seguinte pelo teclado: os dois caminhos.
      const certa = celular.locator("#alternativas li", { hasText: /^[A-F]Certa$/ });
      if (i % 2 === 0) {
        await certa.click();
      } else {
        await certa.focus();
        await celular.keyboard.press("Enter");
      }

      // Com um jogador só, responder fecha a pergunta.
      await celular.locator("#tela-resultado").waitFor();
      assert.equal(await celular.locator("#veredito").textContent(), "Acertou!", `pergunta ${i + 1}`);

      // Do segundo acerto seguido em diante, o bônus aparece.
      if (i >= 1) {
        await celular.locator("#sequencia", { hasText: `${i + 1} seguidas` }).waitFor();
      }

      // Ninguém clica em nada: a próxima abre sozinha depois do resultado.
    }

    // ----- Fim: pódio nas duas telas -----
    await telao.locator("#tela-fim").waitFor();
    await telao.locator("#podio .degrau-1 .nome-podio", { hasText: "Ana" }).waitFor();

    await celular.locator("#tela-fim").waitFor();
    assert.equal(await celular.locator("#colocacao").textContent(), "1º lugar");
    await celular.locator("#podio .degrau-1.eu").waitFor();

    assert.deepEqual(erros, []);

    await contextoTelao.close();
    await contextoCelular.close();
  });

  it("quem recarrega no meio da pergunta continua nela, e o telão não encerra nada no meio", async () => {
    // Conta e quiz próprios: o teste roda sozinho, sem depender do anterior.
    const dono = criarCliente(base);
    await dono.post("/api/usuarios", { nome: "Professora", email: "professora@exemplo.com", senha: "uma-senha-boa" });
    const { dados } = await dono.post("/api/quizzes", { titulo: "Quiz curto", perguntas: perguntas() });
    await dono.post(`/api/quizzes/${dados.quiz.id}/publicar`);

    const contextoTelao = await navegador.newContext();
    const corte = dono.cookieAtual.indexOf("=");
    await contextoTelao.addCookies([{ name: dono.cookieAtual.slice(0, corte), value: dono.cookieAtual.slice(corte + 1), url: base }]);
    const telao = await contextoTelao.newPage();
    const contextoCelular = await navegador.newContext({ viewport: { width: 390, height: 800 } });
    const celular = await contextoCelular.newPage();

    const erros = [];
    telao.on("pageerror", (erro) => erros.push(`telão: ${erro.message}`));
    celular.on("pageerror", (erro) => erros.push(`celular: ${erro.message}`));

    await telao.goto(`${base}/quiz.html?id=${dados.quiz.id}`);
    await telao.locator("#titulo", { hasText: "Quiz curto" }).waitFor({ timeout: 5000 });
    await telao.locator("#botao-jogar").click();
    await telao.locator("#so-apresentar").check();
    await telao.locator("#confirmar-abrir-sala").click();
    await telao.locator("#tela-espera").waitFor();
    const codigo = (await telao.locator("#codigo").textContent()).trim();

    await celular.goto(`${base}/jogar.html?codigo=${codigo}`);
    await celular.locator("#apelido").fill("Bia");
    await celular.locator("#botao").click();
    await celular.locator("#tela-espera").waitFor();
    await telao.locator("#lista li", { hasText: "Bia" }).waitFor();
    await telao.locator("#botao-comecar").click();

    // ----- Recarrega com a pergunta 1 no ar -----
    // Antes, caía na tela de entrada (como se tivesse sido expulsa) e
    // perdia a pergunta. Agora volta para ela, com o tempo que sobra.
    await celular.locator("#posicao", { hasText: "Pergunta 1 de" }).waitFor();
    await celular.reload();
    await celular.locator("#tela-pergunta").waitFor({ timeout: 5000 });
    assert.equal(await celular.locator("#tela-entrada").isVisible(), false);
    assert.match(await celular.locator("#posicao").textContent(), /^Pergunta 1 de/);
    assert.ok(Number(await celular.locator("#cronometro").textContent()) <= 10);

    await celular.locator("#alternativas li", { hasText: /^[A-F]Certa$/ }).click();
    await celular.locator("#tela-resultado").waitFor();
    assert.equal(await celular.locator("#veredito").textContent(), "Acertou!");

    // ----- Pergunta 2 no ar (abriu sozinha): chega alguém atrasado -----
    await celular.locator("#posicao", { hasText: "Pergunta 2 de" }).waitFor();

    // Chegou no meio da pergunta: vê a pergunta, mas só assiste a ela.
    const contextoAtrasado = await navegador.newContext({ viewport: { width: 390, height: 800 } });
    const atrasado = await contextoAtrasado.newPage();
    atrasado.on("pageerror", (erro) => erros.push(`atrasado: ${erro.message}`));
    await atrasado.goto(`${base}/jogar.html?codigo=${codigo}`);
    await atrasado.locator("#apelido").fill("Dani");
    await atrasado.locator("#botao").click();
    await atrasado.locator("#tela-pergunta").waitFor();
    await atrasado.locator("#assistindo", { hasText: "a próxima é sua" }).waitFor();
    assert.ok(await atrasado.locator("#alternativas").evaluate((lista) => lista.classList.contains("travada")));
    // E não entra na conta de quem responde: continua "de 1".
    await telao.locator("#lista li", { hasText: "Dani" }).waitFor({ state: "attached" });
    assert.equal(await telao.locator("#total-jogadores").textContent(), "1");

    // ----- Com a partida andando, o telão não controla nada -----
    // Nem fecha a pergunta, nem avança, nem encerra: os pontos dependem
    // do tempo de cada um, e a partida anda sozinha.
    assert.equal(await telao.getByRole("button", { name: /Encerrar|Próxima/ }).count(), 0);
    // O "⚙ Sala" mostra só quem está na sala, para banir.
    await telao.locator("#tela-pergunta").getByRole("button", { name: "⚙ Sala" }).click();
    const painel = telao.locator("#janela-sala");
    await painel.locator("#titulo-janela-sala", { hasText: "Quem está na sala" }).waitFor();
    assert.equal(await painel.locator("#config-ajustes").isVisible(), false);
    await painel.locator("#config-jogadores li", { hasText: "Dani" }).waitFor();
    await telao.keyboard.press("Escape");
    await painel.waitFor({ state: "hidden" });

    // ----- A partida vai até o fim, sozinha -----
    // Cada pergunta fecha quando todo mundo que pode responder responde
    // (na 2, a Dani só assiste); depois do resultado, a próxima abre.
    for (let n = 2; n <= 10; n++) {
      await celular.locator("#posicao", { hasText: `Pergunta ${n} de` }).waitFor();
      await celular.locator("#alternativas li", { hasText: /^[A-F]Certa$/ }).click();
      if (n > 2) {
        await atrasado.locator("#posicao", { hasText: `Pergunta ${n} de` }).waitFor();
        await atrasado.locator("#alternativas li", { hasText: /^[A-F]Errada$/ }).click();
      }
      await telao.locator("#titulo-resultado", { hasText: `Resultado da pergunta ${n}` }).waitFor();
    }

    // Pódio nas duas telas.
    await telao.locator("#tela-fim").waitFor();
    await telao.locator("#podio .degrau-1 .nome-podio", { hasText: "Bia" }).waitFor();
    await celular.locator("#tela-fim").waitFor();
    assert.equal(await celular.locator("#colocacao").textContent(), "1º lugar");
    await celular.locator("#caixa-avaliar").waitFor();

    // ----- A sala continua: "Nova partida nesta sala" volta todos à espera -----
    await telao.getByRole("button", { name: "Nova partida nesta sala" }).click();
    await telao.locator("#tela-espera").waitFor();
    await celular.locator("#tela-espera").waitFor();
    await atrasado.locator("#tela-espera").waitFor();
    assert.equal(await telao.locator("#total").textContent(), "2");
    assert.ok(await telao.locator("#botao-comecar").isEnabled());

    assert.deepEqual(erros, []);

    await contextoTelao.close();
    await contextoCelular.close();
    await contextoAtrasado.close();
  });

  it("o lobby lista a sala com o acesso dela, e a privada pede a senha", async () => {
    const dono = criarCliente(base);
    await dono.post("/api/usuarios", { nome: "Organizadora", email: "organiza@exemplo.com", senha: "uma-senha-boa" });
    const { dados } = await dono.post("/api/quizzes", { titulo: "Quiz da turma", perguntas: perguntas() });
    await dono.post(`/api/quizzes/${dados.quiz.id}/publicar`);

    const contextoTelao = await navegador.newContext();
    const corte = dono.cookieAtual.indexOf("=");
    await contextoTelao.addCookies([{ name: dono.cookieAtual.slice(0, corte), value: dono.cookieAtual.slice(corte + 1), url: base }]);
    const telao = await contextoTelao.newPage();
    const contextoCelular = await navegador.newContext({ viewport: { width: 390, height: 800 } });
    const celular = await contextoCelular.newPage();

    const erros = [];
    telao.on("pageerror", (erro) => erros.push(`telão: ${erro.message}`));
    celular.on("pageerror", (erro) => erros.push(`celular: ${erro.message}`));

    // ----- Quem apresenta escolhe: privada, com senha -----
    await telao.goto(`${base}/quiz.html?id=${dados.quiz.id}`);
    await telao.locator("#titulo", { hasText: "Quiz da turma" }).waitFor({ timeout: 5000 });
    // (A partida se monta na janela que o "Abrir sala" abre.)
    await telao.locator("#botao-jogar").click();
    await telao.getByRole("radio", { name: /^Privada/ }).check();
    await telao.locator("#senha-sala").fill("turma3b");
    await telao.getByText("Mais opções").click();
    await telao.locator("#limite-sala").fill("5");
    await telao.locator("#so-apresentar").check();
    await telao.locator("#confirmar-abrir-sala").click();
    await telao.locator("#tela-espera").waitFor();
    await telao.locator("#acesso-sala", { hasText: "Privada" }).waitFor();
    // A senha não passou pelo endereço da página.
    assert.ok(!telao.url().includes("turma3b"));

    // ----- O celular, sem código: "Salas abertas", no topo do catálogo -----
    await celular.goto(`${base}/index.html`);
    await celular.getByRole("link", { name: "Salas abertas" }).click();
    await celular.locator("#tela-salas").waitFor();
    assert.match(celular.url(), /#salas$/);
    const sala = celular.locator(".sala-lobby", { hasText: "Quiz da turma" });
    await sala.waitFor({ timeout: 8000 });
    assert.match(await sala.textContent(), /Privada · com senha/);
    assert.match(await sala.textContent(), /por Organizadora · na espera/);
    // Quantos estão e quantos cabem: a sala foi aberta com no máximo 5.
    assert.match(await sala.locator(".lotacao-sala").textContent(), /0\/5/);

    // Entrar com código é uma opção da mesma tela.
    await celular.getByRole("button", { name: "Entrar com código" }).click();
    await celular.locator("#janela-codigo").waitFor();
    await celular.keyboard.press("Escape");

    // O botão é "Entrar" em toda sala; nesta, o clique pede a senha.
    await sala.getByRole("button", { name: "Entrar", exact: true }).click();
    const janela = celular.locator(".janela-senha-sala");
    await janela.getByLabel("Senha da sala").fill("errada");
    await janela.getByRole("button", { name: "Entrar" }).click();
    await janela.locator(".erro", { hasText: "Senha incorreta" }).waitFor();

    // Senha certa: abre a janela de sempre, já com o código, para o apelido.
    await janela.getByLabel("Senha da sala").fill("turma3b");
    await janela.getByRole("button", { name: "Entrar" }).click();
    const codigo = (await telao.locator("#codigo").textContent()).trim();
    await celular.locator("#janela-codigo").waitFor();
    assert.equal(await celular.locator("#campo-codigo").inputValue(), codigo);

    await celular.locator("#campo-apelido").fill("Caio");
    await celular.locator("#botao-entrar-sala").click();
    await celular.waitForURL(/jogar\.html/);
    await celular.locator("#tela-espera").waitFor();
    await telao.locator("#lista li", { hasText: "Caio" }).waitFor();

    // ----- A lista se atualiza sozinha: a sala já com um jogador -----
    const outra = await contextoCelular.newPage();
    await outra.goto(`${base}/index.html#salas`);
    await outra.locator(".sala-lobby", { hasText: /Quiz da turma.*1\/5/ }).waitFor({ timeout: 8000 });

    // O Voltar sai da tela das salas e volta ao catálogo.
    await outra.getByRole("link", { name: "Voltar ao catálogo" }).click();
    await outra.locator("#tela-quizzes").waitFor();
    assert.ok(!outra.url().includes("#salas"));

    // ----- O Voltar do navegador, dentro da sala, pergunta antes -----
    // Antes, saía da sala sem aviso e a página anterior voltava com a
    // janela do código ainda aberta.
    await celular.evaluate(() => history.back());
    const pergunta = celular.locator(".janela-confirmar", { hasText: "Sair da sala?" });
    await pergunta.waitFor();
    await pergunta.getByRole("button", { name: "Continuar na sala" }).click();
    await celular.locator("#tela-espera").waitFor();
    // Ficou: a página empilha de novo a entrada que segura o Voltar.
    await celular.waitForFunction(() => history.state?.naSala === true);
    assert.match(celular.url(), /jogar\.html/);

    await celular.evaluate(() => history.back());
    await pergunta.getByRole("button", { name: "Sair da sala" }).click();
    await celular.waitForURL(/index\.html#salas$/);
    await celular.locator("#tela-salas").waitFor();
    assert.equal(await celular.locator("dialog[open]").count(), 0, "nenhuma janela aberta ao voltar");
    await telao.locator("#lista li", { hasText: "Caio" }).waitFor({ state: "detached" });

    // ----- Pelo código (o link com ele preenchido), a sala privada também pede a senha -----
    const pelaLista = await contextoCelular.newPage();
    pelaLista.on("pageerror", (erro) => erros.push(`pelo código: ${erro.message}`));
    await pelaLista.goto(`${base}/jogar.html?codigo=${codigo}`);
    await pelaLista.locator("#bloco-senha").waitFor();
    await pelaLista.locator("#apelido").fill("Eva");
    await pelaLista.locator("#botao").click();
    await pelaLista.locator("#erro", { hasText: "digite a senha" }).waitFor();

    await pelaLista.locator("#senha").fill("errada");
    await pelaLista.locator("#botao").click();
    await pelaLista.locator("#erro", { hasText: "Senha incorreta" }).waitFor();

    await pelaLista.locator("#senha").fill("turma3b");
    await pelaLista.locator("#botao").click();
    await pelaLista.locator("#tela-espera").waitFor();
    await telao.locator("#lista li", { hasText: "Eva" }).waitFor();

    assert.deepEqual(erros, []);

    await contextoTelao.close();
    await contextoCelular.close();
  });

  it("dá para trocar de resposta, vê quem está jogando, e o placar só sai no fim", async () => {
    ritmo.pausaResultadoMs = 8000; // o resultado fica na tela enquanto o teste o examina
    const dono = criarCliente(base);
    await dono.post("/api/usuarios", { nome: "Apresenta", email: "apresenta@exemplo.com", senha: "uma-senha-boa" });
    const { dados } = await dono.post("/api/quizzes", { titulo: "Quiz a dois", perguntas: perguntas() });
    await dono.post(`/api/quizzes/${dados.quiz.id}/publicar`);

    const contextoTelao = await navegador.newContext();
    const corte = dono.cookieAtual.indexOf("=");
    await contextoTelao.addCookies([{ name: dono.cookieAtual.slice(0, corte), value: dono.cookieAtual.slice(corte + 1), url: base }]);
    const telao = await contextoTelao.newPage();
    const contextoAna = await navegador.newContext({ viewport: { width: 390, height: 800 } });
    const ana = await contextoAna.newPage();
    // O Bruno joga com conta: a ficha dele tem rosto e abre o perfil.
    const contaBruno = criarCliente(base);
    await contaBruno.post("/api/usuarios", { nome: "Bruno", email: "bruno@exemplo.com", senha: "uma-senha-boa" });
    const contextoBruno = await navegador.newContext({ viewport: { width: 390, height: 800 } });
    const corteBruno = contaBruno.cookieAtual.indexOf("=");
    await contextoBruno.addCookies([{ name: contaBruno.cookieAtual.slice(0, corteBruno), value: contaBruno.cookieAtual.slice(corteBruno + 1), url: base }]);
    const bruno = await contextoBruno.newPage();

    const erros = [];
    for (const [nome, pagina] of [["telão", telao], ["ana", ana], ["bruno", bruno]]) {
      pagina.on("pageerror", (erro) => erros.push(`${nome}: ${erro.message}`));
    }

    await telao.goto(`${base}/quiz.html?id=${dados.quiz.id}`);
    await telao.locator("#titulo", { hasText: "Quiz a dois" }).waitFor({ timeout: 5000 });
    await telao.locator("#botao-jogar").click();
    await telao.locator("#so-apresentar").check();
    await telao.locator("#confirmar-abrir-sala").click();
    await telao.locator("#tela-espera").waitFor();
    const codigo = (await telao.locator("#codigo").textContent()).trim();

    await ana.goto(`${base}/jogar.html?codigo=${codigo}`);
    await ana.locator("#apelido").fill("Ana");
    await ana.locator("#botao").click();
    await ana.locator("#tela-espera").waitFor();
    await bruno.goto(`${base}/jogar.html?codigo=${codigo}`);
    await bruno.locator("#entrando-como", { hasText: "Bruno" }).waitFor();
    await bruno.locator("#botao").click();
    await bruno.locator("#tela-espera").waitFor();
    await telao.locator("#lista li", { hasText: "Bruno" }).waitFor();
    await telao.locator("#botao-comecar").click();

    // ----- Na pergunta, quem está jogando junto aparece, com o rosto -----
    await ana.locator("#tela-pergunta").waitFor();
    // A sua ficha vem primeiro e diz "Você"; o nome inteiro fica no title.
    const minha = ana.locator("#quem-joga li").first();
    await minha.locator(".nome-ficha", { hasText: "Você" }).waitFor();
    assert.equal(await minha.getAttribute("title"), "Ana (você)");
    assert.equal(await ana.locator("#quem-joga li .avatar-ficha").count(), 2);
    // Sem conta, a Ana é só o apelido; o Bruno, com conta, abre o perfil.
    assert.equal(await ana.locator("#quem-joga li.eu .ficha-perfil").count(), 0);
    await ana.locator("#quem-joga").getByRole("button", { name: "Perfil de Bruno" }).click();
    const cartao = ana.locator("#cartao-autor");
    await cartao.locator(".nome-cartao", { hasText: "Bruno" }).waitFor();
    const verPerfil = cartao.getByRole("link", { name: "Ver perfil completo" });
    assert.match(await verPerfil.getAttribute("href"), /^perfil\.html\?id=\d+$/);
    assert.equal(await verPerfil.getAttribute("target"), "_blank", "o perfil abre em outra aba: sair daqui é sair do jogo");
    await ana.keyboard.press("Escape");
    await cartao.waitFor({ state: "hidden" });

    // ----- Trocar de resposta: a escolha nova substitui a anterior -----
    const errada = ana.locator("#alternativas li", { hasText: /^[A-F]Errada$/ });
    const certa = ana.locator("#alternativas li", { hasText: /^[A-F]Certa$/ });
    await errada.click();
    await ana.locator("#aguardando", { hasText: "Dá para trocar" }).waitFor();
    await ana.locator("#ja-responderam", { hasText: "1" }).waitFor();
    await certa.click();
    await ana.waitForFunction(() => document.querySelector("#alternativas li.escolhida")?.textContent.endsWith("Certa"));
    assert.equal(await ana.locator("#alternativas li.escolhida").count(), 1);
    assert.equal(await ana.locator("#ja-responderam").textContent(), "1", "trocar não conta duas vezes");

    // Bruno responde (errado): a pergunta fecha.
    await bruno.locator("#alternativas li", { hasText: /^[A-F]Errada$/ }).click();

    // ----- O veredito: com a certa, sem pontos e sem placar -----
    await ana.locator("#tela-resultado").waitFor();
    assert.equal(await ana.locator("#veredito").textContent(), "Acertou!");
    assert.equal(await ana.locator("#icone-veredito").textContent(), "✓");
    await bruno.locator("#tela-resultado").waitFor();
    assert.equal(await bruno.locator("#veredito").textContent(), "Errou");
    assert.equal(await bruno.locator("#resposta-certa").textContent(), "A certa era: Certa");
    // Nem pontos, nem placar, nem quantos acertaram: só o próprio veredito.
    for (const pagina of [ana, bruno]) {
      // O veredito não traz número nenhum (pontos, total, acertos)...
      assert.doesNotMatch(await pagina.locator("#cartao-veredito").innerText(), /\d/, "nada de pontos no veredito");
      // ...e a tela não traz placar nem quantos acertaram (o "Na sala · 2"
      // embaixo é só quem está jogando).
      const texto = await pagina.locator("#tela-resultado").innerText();
      assert.doesNotMatch(texto, /pontos|acert(ou|aram) esta/i);
      assert.equal(await pagina.locator("#tela-resultado .placar").count(), 0);
    }

    // A partida anda sozinha: as telas contam até a próxima pergunta.
    await ana.locator("#proxima-em", { hasText: /^Próxima pergunta em \d+ s$/ }).waitFor();
    await telao.locator("#proxima-em", { hasText: /^Próxima pergunta em \d+ s$/ }).waitFor();

    // O telão também: qual era a certa, sem contar quantos escolheram cada uma.
    await telao.locator("#tela-resultado").waitFor();
    assert.equal(await telao.locator("#tela-resultado .placar").count(), 0);
    assert.doesNotMatch(await telao.locator("#distribuicao").innerText(), /\d/);
    assert.equal(await telao.locator("#distribuicao li.certa .quantos").textContent(), "✓");

    assert.deepEqual(erros, []);
    await contextoTelao.close();
    await contextoAna.close();
    await contextoBruno.close();
  });

  it("quem apresenta joga pelo telão, bane pelo ✕ e troca o quiz sem trocar o código", async () => {
    ritmo.pausaResultadoMs = 8000; // o resultado fica na tela enquanto o teste o examina
    const dono = criarCliente(base);
    await dono.post("/api/usuarios", { nome: "Manda", email: "manda@exemplo.com", senha: "uma-senha-boa" });
    const ids = {};
    for (const titulo of ["Quiz de abertura", "Quiz seguinte"]) {
      const { dados } = await dono.post("/api/quizzes", { titulo, perguntas: perguntas() });
      await dono.post(`/api/quizzes/${dados.quiz.id}/publicar`);
      ids[titulo] = dados.quiz.id;
    }

    const contextoTelao = await navegador.newContext();
    const corte = dono.cookieAtual.indexOf("=");
    await contextoTelao.addCookies([{ name: dono.cookieAtual.slice(0, corte), value: dono.cookieAtual.slice(corte + 1), url: base }]);
    const telao = await contextoTelao.newPage();
    const contextoAna = await navegador.newContext({ viewport: { width: 390, height: 800 } });
    const ana = await contextoAna.newPage();
    const contextoTroll = await navegador.newContext({ viewport: { width: 390, height: 800 } });
    const troll = await contextoTroll.newPage();

    const erros = [];
    for (const [nome, pagina] of [["telão", telao], ["ana", ana], ["troll", troll]]) {
      pagina.on("pageerror", (erro) => erros.push(`${nome}: ${erro.message}`));
    }

    await telao.goto(`${base}/quiz.html?id=${ids["Quiz de abertura"]}`);
    await telao.locator("#titulo", { hasText: "Quiz de abertura" }).waitFor({ timeout: 5000 });
    await telao.locator("#botao-jogar").click();
    await telao.locator("#confirmar-abrir-sala").click();
    await telao.locator("#tela-espera").waitFor();
    const codigo = (await telao.locator("#codigo").textContent()).trim();
    assert.equal(await telao.locator("#titulo-quiz-sala").textContent(), "Quiz de abertura");

    // Quem abre a sala joga (o padrão): a própria ficha, sem ✕.
    const minhaFicha = telao.locator("#lista li.eu");
    await minhaFicha.filter({ hasText: "Manda (você)" }).waitFor();
    assert.equal(await minhaFicha.locator(".banir-jogador").count(), 0);

    for (const [pagina, apelido] of [[ana, "Ana"], [troll, "Troll"]]) {
      await pagina.goto(`${base}/jogar.html?codigo=${codigo}`);
      await pagina.locator("#apelido").fill(apelido);
      await pagina.locator("#botao").click();
      await pagina.locator("#tela-espera").waitFor();
    }

    // ----- Banir: o ✕ da ficha, com confirmação -----
    await telao.locator("#lista").getByRole("button", { name: "Banir Troll" }).click();
    await telao.locator(".janela-confirmar").getByRole("button", { name: "Banir" }).click();

    // O celular dele volta à entrada, com o motivo — e não fica tentando reconectar.
    await troll.locator("#erro", { hasText: "Quem apresenta tirou você desta sala." }).waitFor();
    await telao.locator("#lista li", { hasText: "Troll" }).waitFor({ state: "detached" });
    assert.equal(await telao.locator("#lista li").count(), 2, "ficam quem apresenta e a Ana");

    // ----- Trocar de quiz pelo painel -----
    await telao.locator("#tela-espera").getByRole("button", { name: "⚙ Configurar sala" }).click();
    const painel = telao.locator("#janela-sala");
    // Quem foi banido aparece lá, para desfazer se foi engano.
    await painel.locator("#config-banidos li", { hasText: "Troll" }).waitFor();

    await painel.getByRole("button", { name: "Trocar de quiz" }).click();
    await painel.locator("#busca-quiz-sala").fill("seguinte");
    await painel.locator(".opcao-quiz-sala", { hasText: "Quiz seguinte" }).click();
    await painel.getByRole("button", { name: "Salvar" }).click();
    await painel.waitFor({ state: "hidden" });

    // O mesmo código; o telão e o celular mostram o quiz novo.
    await telao.locator("#titulo-quiz-sala", { hasText: "Quiz seguinte" }).waitFor();
    assert.equal((await telao.locator("#codigo").textContent()).trim(), codigo);
    await ana.locator("#titulo-sala", { hasText: "Quiz seguinte" }).waitFor();

    // ----- Quem apresenta responde no telão e vê o próprio veredito -----
    await telao.locator("#botao-comecar").click();
    await telao.locator("#dica-jogar", { hasText: "Você também joga" }).waitFor();
    await telao.locator("#alternativas li", { hasText: /^[A-F]Certa$/ }).click();
    await telao.locator("#dica-jogar", { hasText: "Resposta enviada" }).waitFor();
    await ana.locator("#alternativas li", { hasText: /^[A-F]Errada$/ }).click();

    await telao.locator("#tela-resultado").waitFor();
    await telao.locator("#meu-veredito", { hasText: "Você acertou!" }).waitFor();

    assert.deepEqual(erros, []);
    await contextoTelao.close();
    await contextoAna.close();
    await contextoTroll.close();
  });

  it("o telão recarregado volta para a sala; quem sai passa a sala, e quem recebe assume pelo celular", async () => {
    const dono = criarCliente(base);
    await dono.post("/api/usuarios", { nome: "Saulo", email: "saulo@exemplo.com", senha: "uma-senha-boa" });
    const { dados } = await dono.post("/api/quizzes", { titulo: "Quiz passado adiante", perguntas: perguntas() });
    await dono.post(`/api/quizzes/${dados.quiz.id}/publicar`);
    const contaCarla = criarCliente(base);
    await contaCarla.post("/api/usuarios", { nome: "Carla", email: "carla@exemplo.com", senha: "uma-senha-boa" });

    async function contextoDe(conta, opcoes = {}) {
      const contexto = await navegador.newContext(opcoes);
      const corte = conta.cookieAtual.indexOf("=");
      await contexto.addCookies([{ name: conta.cookieAtual.slice(0, corte), value: conta.cookieAtual.slice(corte + 1), url: base }]);
      return contexto;
    }
    const contextoTelao = await contextoDe(dono);
    const telao = await contextoTelao.newPage();
    const contextoCarla = await contextoDe(contaCarla, { viewport: { width: 390, height: 800 } });
    const carla = await contextoCarla.newPage();

    const erros = [];
    for (const [nome, pagina] of [["telão", telao], ["carla", carla]]) {
      pagina.on("pageerror", (erro) => erros.push(`${nome}: ${erro.message}`));
    }

    await telao.goto(`${base}/quiz.html?id=${dados.quiz.id}`);
    await telao.locator("#titulo", { hasText: "Quiz passado adiante" }).waitFor({ timeout: 5000 });
    await telao.locator("#botao-jogar").click();
    await telao.locator("#confirmar-abrir-sala").click();
    await telao.locator("#tela-espera").waitFor();
    const codigo = (await telao.locator("#codigo").textContent()).trim();

    await carla.goto(`${base}/jogar.html?codigo=${codigo}`);
    await carla.locator("#entrando-como", { hasText: "Carla" }).waitFor();
    await carla.locator("#botao").click();
    await carla.locator("#tela-espera").waitFor();
    await telao.locator("#lista li", { hasText: "Carla" }).waitFor();

    // ----- F5 no telão: volta para a mesma sala, em vez de largá-la -----
    await telao.reload();
    await telao.locator("#tela-espera").waitFor();
    assert.equal((await telao.locator("#codigo").textContent()).trim(), codigo);
    await telao.locator("#lista li.eu", { hasText: "Saulo (você)" }).waitFor();
    await telao.locator("#lista li", { hasText: "Carla" }).waitFor();

    // ----- Quem apresenta sai: a sala passa para a Carla, na hora -----
    await telao.locator("#tela-espera").getByRole("button", { name: "Sair da sala" }).click();
    await telao.locator(".janela-confirmar").getByRole("button", { name: "Sair da sala" }).click();
    await telao.locator("#tela-quizzes").waitFor();

    // O celular dela troca a tela de jogar pela de apresentar, com um aviso.
    await carla.waitForURL(/index\.html/);
    const aviso = carla.locator(".janela-confirmar", { hasText: "A sala agora é sua" });
    await aviso.waitFor();
    await aviso.getByRole("button", { name: "Entendi" }).click();
    assert.equal((await carla.locator("#codigo").textContent()).trim(), codigo);
    await carla.locator("#lista li.eu", { hasText: "Carla (você)" }).waitFor();
    assert.ok(await carla.locator("#botao-comecar").isEnabled());

    assert.deepEqual(erros, []);
    await contextoTelao.close();
    await contextoCarla.close();
  });
});

describe("sem conta", () => {
  it("abre sala pela página do quiz, joga pelo telão e volta à sala depois do F5", async () => {
    const dono = criarCliente(base);
    await dono.post("/api/usuarios", { nome: "Autora", email: "autora@exemplo.com", senha: "uma-senha-boa" });
    const { dados } = await dono.post("/api/quizzes", { titulo: "Quiz do catálogo", perguntas: perguntas() });
    await dono.post(`/api/quizzes/${dados.quiz.id}/publicar`);

    // Um navegador sem conta nenhuma.
    const contexto = await navegador.newContext();
    const telao = await contexto.newPage();
    const erros = [];
    telao.on("pageerror", (erro) => erros.push(erro.message));

    await telao.goto(`${base}/quiz.html?id=${dados.quiz.id}`);
    // A janela de abrir a sala pede o nome (sem conta); sem ele, não abre.
    await telao.locator("#botao-jogar").click();
    await telao.locator("#campo-apelido-sala").waitFor();
    await telao.locator("#confirmar-abrir-sala").click();
    await telao.locator("#erro-abrir-sala", { hasText: "Escolha um nome" }).waitFor();
    await telao.locator("#apelido-sala").fill("Visitante");
    await telao.locator("#confirmar-abrir-sala").click();

    await telao.locator("#tela-espera").waitFor();
    const codigo = (await telao.locator("#codigo").textContent()).trim();
    await telao.locator("#lista li.eu", { hasText: "Visitante (você)" }).waitFor();

    // F5: a chave da sala ficou na aba, e o telão volta para ela.
    await telao.reload();
    await telao.locator("#tela-espera").waitFor();
    assert.equal((await telao.locator("#codigo").textContent()).trim(), codigo);
    await telao.locator("#lista li.eu", { hasText: "Visitante (você)" }).waitFor();

    assert.deepEqual(erros, []);
    await contexto.close();
  });

  it("monta um quiz, é avisado de que ele não fica salvo, e salva ao criar a conta", async () => {
    const contexto = await navegador.newContext();
    const editor = await contexto.newPage();
    const erros = [];
    editor.on("pageerror", (erro) => erros.push(erro.message));

    // O quiz já montado nesta aba (como depois de um F5): 10 perguntas.
    await editor.addInitScript((rascunho) => {
      if (!sessionStorage.getItem("quiz-rascunho-sem-conta")) {
        sessionStorage.setItem("quiz-rascunho-sem-conta", JSON.stringify(rascunho));
      }
    }, { titulo: "Quiz de quem não tem conta", descricao: "", perguntas: perguntas() });

    await editor.goto(`${base}/editor.html`);
    await editor.locator("#aviso-sem-conta", { hasText: "Você está sem conta" }).waitFor();
    assert.equal(await editor.locator("#titulo").inputValue(), "Quiz de quem não tem conta");

    // Tentar sair: a janela oferece a conta; "continuar editando" fica.
    await editor.locator("a.botao-voltar").click();
    const sair = editor.locator(".janela-conta", { hasText: "Seu quiz não está salvo" });
    await sair.waitFor();
    await sair.getByRole("button", { name: "Continuar editando" }).click();
    await sair.waitFor({ state: "detached" });
    assert.match(editor.url(), /editor\.html$/);

    // Salvar pede a conta, ali mesmo; criada, o quiz vira rascunho dela.
    await editor.locator("#botao-salvar").click();
    const conta = editor.locator(".janela-conta", { hasText: "Crie uma conta para salvar" });
    await conta.waitFor();
    await conta.getByLabel("Nome").fill("Nova Pessoa");
    await conta.getByLabel("E-mail").fill("nova@exemplo.com");
    await conta.getByLabel("Senha").fill("uma-senha-boa");
    await conta.getByRole("button", { name: "Criar conta" }).click();

    await editor.locator("#aviso-salvo", { hasText: "Quiz criado." }).waitFor();
    assert.match(editor.url(), /editor\.html\?id=\d+$/);
    assert.equal(await editor.locator("#aviso-sem-conta").isVisible(), false);
    const meus = await editor.evaluate(async () => (await (await fetch("/api/quizzes?meus=1")).json()).quizzes);
    assert.deepEqual(meus.map((q) => q.titulo), ["Quiz de quem não tem conta"]);

    assert.deepEqual(erros, []);
    await contexto.close();
  });

  it("monta um quiz e joga na hora, sem salvar: a sala abre com ele", async () => {
    const contexto = await navegador.newContext();
    const editor = await contexto.newPage();
    const erros = [];
    editor.on("pageerror", (erro) => erros.push(erro.message));

    await editor.addInitScript((rascunho) => {
      if (!sessionStorage.getItem("quiz-rascunho-sem-conta")) {
        sessionStorage.setItem("quiz-rascunho-sem-conta", JSON.stringify(rascunho));
      }
    }, { titulo: "Quiz da festa", descricao: "", perguntas: perguntas() });

    await editor.goto(`${base}/editor.html`);
    await editor.locator("#aviso-sem-conta").waitFor();
    await editor.getByRole("button", { name: "Jogar agora" }).click();

    const janela = editor.locator("#janela-jogar-agora");
    await janela.getByLabel("Seu nome").fill("Visitante");
    await janela.getByLabel("Senha da sala").fill("festa123");
    await janela.getByRole("button", { name: "Abrir sala" }).click();

    // O telão abre a sala com o quiz da tela, avisando que ele não fica salvo.
    await editor.waitForURL(/index\.html/);
    const aviso = editor.locator(".janela-confirmar", { hasText: "Sala aberta com o seu quiz" });
    await aviso.waitFor();
    await aviso.getByRole("button", { name: "Entendi" }).click();
    await editor.locator("#titulo-quiz-sala", { hasText: "Quiz da festa" }).waitFor();
    await editor.locator("#detalhe-quiz-sala", { hasText: "não fica salvo" }).waitFor();
    await editor.locator("#lista li.eu", { hasText: "Visitante (você)" }).waitFor();
    const codigo = (await editor.locator("#codigo").textContent()).trim();

    // Um amigo entra com o código e a senha.
    const amigo = await contexto.newPage();
    await amigo.goto(`${base}/jogar.html?codigo=${codigo}`);
    await amigo.locator("#apelido").fill("Amigo");
    await amigo.locator("#senha").fill("festa123");
    await amigo.locator("#botao").click();
    await amigo.locator("#titulo-sala", { hasText: "Quiz da festa" }).waitFor();
    await editor.locator("#lista li", { hasText: "Amigo" }).waitFor();

    assert.deepEqual(erros, []);
    await contexto.close();
  });

  it("sair sem salvar leva ao catálogo e o quiz montado some da aba", async () => {
    const contexto = await navegador.newContext();
    const editor = await contexto.newPage();

    await editor.goto(`${base}/editor.html`);
    await editor.locator("#aviso-sem-conta").waitFor();
    await editor.locator("#titulo").fill("Quiz que vai embora");

    await editor.locator("a.botao-voltar").click();
    await editor.locator(".janela-conta").getByRole("button", { name: "Sair sem salvar" }).click();
    await editor.waitForURL(/index\.html$/);

    assert.equal(await editor.evaluate(() => sessionStorage.getItem("quiz-rascunho-sem-conta")), null);
    await editor.goto(`${base}/editor.html`);
    await editor.locator("#aviso-sem-conta").waitFor();
    assert.equal(await editor.locator("#titulo").inputValue(), "");
    await contexto.close();
  });
});
