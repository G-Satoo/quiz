// ============================================================
// Uma pergunta de sim ou não, na janela do site
//
//   if (await confirmar({ titulo, texto, sim: "Duplicar" })) { ... }
//
// Para ações que CRIAM ou MUDAM algo com um clique só — duplicar
// um quiz, por exemplo, grava uma cópia na conta da pessoa. Um
// clique sem querer não deveria deixar rascunho para trás.
//
// É um <dialog> de verdade: Esc e o botão Cancelar respondem "não",
// e o foco volta para onde estava quando ele fecha.
// ============================================================

export function confirmar({ titulo, texto = "", sim = "Confirmar", nao = "Cancelar" }) {
  return new Promise((resolver) => {
    const janela = document.createElement("dialog");
    janela.className = "janela janela-confirmar";

    const h2 = document.createElement("h2");
    h2.textContent = titulo; // texto, nunca innerHTML: o título pode citar um quiz

    const p = document.createElement("p");
    p.className = "subtitulo";
    p.textContent = texto;

    const botoes = document.createElement("div");
    botoes.className = "botoes-confirmar";

    const cancelar = document.createElement("button");
    cancelar.type = "button";
    cancelar.className = "discreto";
    cancelar.textContent = nao;
    cancelar.addEventListener("click", () => janela.close("nao"));

    const aceitar = document.createElement("button");
    aceitar.type = "button";
    aceitar.textContent = sim;
    aceitar.addEventListener("click", () => janela.close("sim"));

    botoes.append(cancelar, aceitar);
    janela.append(h2, p, botoes);

    // Esc fecha sem valor: conta como "não".
    janela.addEventListener("close", () => {
      janela.remove();
      resolver(janela.returnValue === "sim");
    });

    document.body.append(janela);
    janela.showModal();
    aceitar.focus();
  });
}

/** Um aviso de um botão só, na mesma janela. */
export function avisar({ titulo, texto = "", ok = "Entendi" }) {
  return new Promise((resolver) => {
    const janela = document.createElement("dialog");
    janela.className = "janela janela-confirmar";

    const h2 = document.createElement("h2");
    h2.textContent = titulo;
    const p = document.createElement("p");
    p.className = "subtitulo texto-aviso";
    p.textContent = texto; // texto, nunca innerHTML

    const botoes = document.createElement("div");
    botoes.className = "botoes-confirmar";
    const fechar = document.createElement("button");
    fechar.type = "button";
    fechar.textContent = ok;
    fechar.addEventListener("click", () => janela.close());
    botoes.append(fechar);

    janela.append(h2, p, botoes);
    janela.addEventListener("close", () => {
      janela.remove();
      resolver();
    });
    document.body.append(janela);
    janela.showModal();
    fechar.focus();
  });
}

/**
 * O recado da moderação que o AUTOR deve ver, ou null.
 *
 * Recusado ou em revisão: o motivo explica o que corrigir ou por que
 * está parado. Publicado por um administrador com um recado de
 * verdade (por exemplo, "as perguntas 2 e 4 foram removidas"): o
 * autor precisa saber que o quiz mudou. O "Aprovado." de sempre não
 * é recado.
 */
export function recadoDaModeracao(quiz) {
  const motivo = quiz.moderacao_motivo?.trim();
  if (!motivo || quiz.recado_dispensado) return null;
  if (quiz.situacao === "recusado" || quiz.situacao === "revisao") return motivo;
  if (quiz.situacao === "publicado" && quiz.moderacao_por === "admin" &&
      motivo !== "Aprovado por um administrador.") return motivo;
  return null;
}

/**
 * Contestar uma recusa: a janela onde o autor diz por que discorda.
 * Mostra o motivo da recusa (a que ele responde) e envia. Devolve
 * true se a contestação foi enviada.
 */
export function contestar({ quizId, tituloDoQuiz, motivoDaRecusa = "" }) {
  return new Promise((resolver) => {
    const janela = document.createElement("dialog");
    janela.className = "janela janela-contestar";

    const h2 = document.createElement("h2");
    h2.textContent = "Contestar a recusa";

    const sobre = document.createElement("p");
    sobre.className = "subtitulo";
    sobre.textContent = `“${tituloDoQuiz}” volta para um moderador, junto com o que você escrever aqui. A resposta chega nas suas notificações.`;

    const recusa = document.createElement("blockquote");
    recusa.className = "recusa-citada";
    recusa.textContent = motivoDaRecusa; // texto, nunca innerHTML

    const rotulo = document.createElement("label");
    // Às vezes a recusa é uma pergunta ("o que você quis dizer?"):
    // a contestação é onde o autor responde.
    rotulo.textContent = "Por que você discorda — ou o que você quis dizer?";
    const campo = document.createElement("textarea");
    campo.rows = 5;
    campo.maxLength = 600;
    campo.placeholder = "Ex.: na pergunta 4 eu quis dizer a altura a partir do nível do mar — aí é o Everest.";
    rotulo.append(campo);

    const contador = document.createElement("small");
    contador.className = "contador-contestacao";
    const contar = () => (contador.textContent = `${campo.value.trim().length}/600`);
    campo.addEventListener("input", contar);
    contar();

    const erro = document.createElement("div");
    erro.className = "erro escondido";

    const botoes = document.createElement("div");
    botoes.className = "botoes-confirmar";
    const cancelar = document.createElement("button");
    cancelar.type = "button";
    cancelar.className = "discreto";
    cancelar.textContent = "Cancelar";
    cancelar.addEventListener("click", () => janela.close());
    const enviar = document.createElement("button");
    enviar.type = "button";
    enviar.textContent = "Enviar contestação";

    let enviou = false;
    enviar.addEventListener("click", async () => {
      enviar.disabled = true;
      erro.classList.add("escondido");
      try {
        const resposta = await fetch(`/api/quizzes/${quizId}/contestacao`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mensagem: campo.value })
        });
        const dados = await resposta.json().catch(() => null);
        if (!resposta.ok) throw new Error(dados?.erro ?? "Não consegui enviar");
        enviou = true;
        janela.close();
      } catch (e) {
        erro.textContent = e.message;
        erro.classList.remove("escondido");
        enviar.disabled = false;
      }
    });
    botoes.append(cancelar, enviar);

    janela.append(h2, sobre);
    if (motivoDaRecusa) janela.append(recusa);
    janela.append(rotulo, contador, erro, botoes);
    janela.addEventListener("close", () => {
      janela.remove();
      resolver(enviou);
    });
    document.body.append(janela);
    janela.showModal();
    campo.focus();
  });
}

/** O autor dispensa o recado (some do perfil e da página do quiz). */
export async function dispensarRecado(quizId) {
  const resposta = await fetch(`/api/quizzes/${quizId}/recado/dispensar`, { method: "POST" });
  return resposta.ok;
}

/** A pergunta de duplicar, igual nas três telas que têm o botão. */
export function confirmarCopia(tituloDoQuiz) {
  return confirmar({
    titulo: "Duplicar este quiz?",
    texto: `Uma cópia de “${tituloDoQuiz}” será salva nos seus quizzes, como rascunho, para você editar.`,
    sim: "Duplicar"
  });
}
