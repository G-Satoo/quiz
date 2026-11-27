// ============================================================
// Notificações: o sininho do topo e o texto de cada uma
//
// montarSininho(lugar) põe o sininho num elemento do topo. Sem
// sessão, não aparece nada. Com sessão, mostra quantas há sem ler e,
// ao clicar, só as NÃO LIDAS: lida (pelo ✕, pelo clique ou em
// "Marcar todas") sai do sininho. O histórico inteiro fica em
// notificacoes.html — e é só lá que se apaga.
//
// textoDaNotificacao(n) é o mesmo texto no sininho e na página: o
// servidor guarda só o tipo e o título do quiz.
// ============================================================

const ICONES = {
  sino: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
  publicado: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>',
  recusado: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  "em-revisao": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  "tirado-do-ar": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/></svg>',
  devolvido: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/></svg>',
  aviso: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>',
  "contestacao-enviada": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>'
};
ICONES["contestacao-aceita"] = ICONES.publicado;
ICONES["contestacao-negada"] = ICONES.recusado;

const TEXTOS = {
  publicado: (t) => [`“${t}” foi publicado`, "Já está no catálogo para todo mundo jogar."],
  recusado: (t) => [`“${t}” não foi publicado`, "Veja o motivo, corrija e envie de novo."],
  "em-revisao": (t) => [`“${t}” está em análise`, "Um moderador vai conferir antes de publicar."],
  "tirado-do-ar": (t) => [`“${t}” saiu do catálogo`, "Um moderador vai revisar as denúncias."],
  devolvido: (t) => [`“${t}” voltou ao catálogo`, "Está de novo no ar."],
  aviso: (t) => [`Recado da moderação sobre “${t}”`, ""],
  "contestacao-enviada": (t) => [`Você contestou a recusa de “${t}”`, "Um moderador vai ler e responder."],
  "contestacao-aceita": (t) => [`Contestação aceita: “${t}” foi publicado`, "O moderador concordou com você."],
  "contestacao-negada": (t) => [`Contestação negada: “${t}” continua recusado`, "Veja a resposta, corrija e envie de novo."]
};

/** { icone, titulo, mensagem } de uma notificação. */
export function textoDaNotificacao(n) {
  const [titulo, padrao] = (TEXTOS[n.tipo] ?? TEXTOS.aviso)(n.quiz_titulo);
  return { icone: ICONES[n.tipo] ?? ICONES.aviso, titulo, mensagem: n.mensagem || padrao };
}

/** "agora", "há 5 min", "há 3 h", "ontem", "12 de nov." */
export function quando(data) {
  const segundos = (Date.now() - new Date(data).getTime()) / 1000;
  if (segundos < 60) return "agora";
  if (segundos < 3600) return `há ${Math.floor(segundos / 60)} min`;
  if (segundos < 86400) return `há ${Math.floor(segundos / 3600)} h`;
  if (segundos < 2 * 86400) return "ontem";
  return new Date(data).toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
}

/** Para onde a notificação leva: o quiz, se ele ainda existe. */
export function destinoDa(n) {
  return n.quiz_id ? `quiz.html?id=${n.quiz_id}` : "notificacoes.html";
}

async function pedir(metodo, caminho, corpo) {
  const resposta = await fetch(caminho, {
    method: metodo,
    headers: corpo ? { "Content-Type": "application/json" } : {},
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  if (!resposta.ok) throw Object.assign(new Error("falhou"), { status: resposta.status });
  return resposta.status === 204 ? null : resposta.json();
}

export function marcarLida(id, lida = true) {
  return pedir("PATCH", `/api/notificacoes/${id}`, { lida });
}

export function marcarTodasLidas() {
  return pedir("POST", "/api/notificacoes/lidas", {});
}

// ------------------------------------------------------------
// O sininho
// ------------------------------------------------------------

const MAX_NO_PAINEL = 6;
const INTERVALO_MS = 60_000; // de quanto em quanto tempo confere se chegou algo

let relogio = null;

/**
 * Põe o sininho em `lugar` (um elemento vazio do topo). Chamar de
 * novo (depois de entrar ou sair da conta) refaz do zero.
 */
export async function montarSininho(lugar) {
  if (!lugar) return;
  clearInterval(relogio);
  lugar.replaceChildren();

  let dados;
  try {
    dados = await pedir("GET", `/api/notificacoes?nao_lidas=1&limite=${MAX_NO_PAINEL}`);
  } catch {
    return; // sem sessão (401) ou fora do ar: sem sininho
  }

  lugar.classList.add("lugar-sininho");

  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "botao-sininho";
  botao.innerHTML = ICONES.sino;
  botao.setAttribute("aria-haspopup", "true");
  botao.setAttribute("aria-expanded", "false");

  const contador = document.createElement("span");
  contador.className = "contador-sininho";
  botao.append(contador);

  const painel = document.createElement("div");
  painel.className = "painel-sininho escondido";

  function pintarContador(n) {
    contador.textContent = n > 9 ? "9+" : String(n);
    contador.classList.toggle("escondido", n === 0);
    botao.setAttribute("aria-label", n === 0 ? "Notificações" : `Notificações: ${n} nova${n === 1 ? "" : "s"}`);
    botao.title = n === 0 ? "Notificações" : `${n} notificação${n === 1 ? "" : "ões"} nova${n === 1 ? "" : "s"}`;
  }

  function desenharPainel({ notificacoes, nao_lidas: naoLidas }) {
    pintarContador(naoLidas);

    const cabeca = document.createElement("div");
    cabeca.className = "cabeca-painel-sininho";
    const titulo = document.createElement("strong");
    titulo.textContent = "Notificações";
    cabeca.append(titulo);

    if (naoLidas > 0) {
      const todas = document.createElement("button");
      todas.type = "button";
      todas.className = "link-botao";
      todas.textContent = "Marcar todas como lidas";
      todas.addEventListener("click", async (evento) => {
        evento.stopPropagation();
        await marcarTodasLidas().catch(() => {});
        recarregar();
      });
      cabeca.append(todas);
    }

    const lista = document.createElement("div");
    lista.className = "lista-sininho";

    if (notificacoes.length === 0) {
      const vazio = document.createElement("p");
      vazio.className = "vazio-sininho";
      vazio.textContent = "Nenhuma notificação nova. As que você já leu ficam em “Ver todas as notificações”.";
      lista.append(vazio);
    }

    for (const n of notificacoes) {
      const { icone, titulo: texto, mensagem } = textoDaNotificacao(n);
      const item = document.createElement("a");
      item.className = `item-sininho tipo-${n.tipo}` + (n.lida_em ? "" : " nao-lida");
      item.href = destinoDa(n);

      const marca = document.createElement("span");
      marca.className = "icone-notificacao";
      marca.innerHTML = icone;

      const corpo = document.createElement("span");
      corpo.className = "corpo-item-sininho";
      const forte = document.createElement("strong");
      forte.textContent = texto; // texto, nunca innerHTML: o título do quiz é de quem escreveu
      const fraco = document.createElement("span");
      fraco.className = "mensagem-item-sininho";
      fraco.textContent = mensagem;
      const hora = document.createElement("span");
      hora.className = "hora-item-sininho";
      hora.textContent = quando(n.criada_em);
      corpo.append(forte, fraco, hora);

      // ✕: marca como lida, e ela sai do sininho. Não apaga: continua
      // no histórico (página de notificações), que é onde se apaga.
      const lida = document.createElement("button");
      lida.type = "button";
      lida.className = "apagar-item-sininho";
      lida.textContent = "✕";
      lida.title = "Marcar como lida";
      lida.setAttribute("aria-label", "Marcar como lida");
      lida.addEventListener("click", async (evento) => {
        evento.preventDefault();
        evento.stopPropagation();
        await marcarLida(n.id).catch(() => {});
        recarregar();
      });

      item.append(marca, corpo, lida);
      // Abrir conta como ler.
      item.addEventListener("click", () => {
        if (!n.lida_em) marcarLida(n.id).catch(() => {});
      });
      lista.append(item);
    }

    const rodape = document.createElement("a");
    rodape.className = "rodape-sininho";
    rodape.href = "notificacoes.html";
    rodape.textContent = "Ver todas as notificações";

    painel.replaceChildren(cabeca, lista, rodape);
  }

  async function recarregar() {
    try {
      desenharPainel(await pedir("GET", `/api/notificacoes?nao_lidas=1&limite=${MAX_NO_PAINEL}`));
    } catch {
      // segue com o que tinha
    }
  }

  botao.addEventListener("click", (evento) => {
    evento.stopPropagation();
    const abrir = painel.classList.contains("escondido");
    painel.classList.toggle("escondido", !abrir);
    botao.setAttribute("aria-expanded", String(abrir));
    if (abrir) recarregar();
  });

  document.addEventListener("click", (evento) => {
    if (!lugar.contains(evento.target)) {
      painel.classList.add("escondido");
      botao.setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") painel.classList.add("escondido");
  });

  desenharPainel(dados);
  lugar.append(botao, painel);

  // Chegou algo enquanto a página estava aberta? Só confere com a aba visível.
  relogio = setInterval(() => {
    if (document.visibilityState === "visible" && painel.classList.contains("escondido")) recarregar();
  }, INTERVALO_MS);
}
