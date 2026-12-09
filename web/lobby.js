// ============================================================
// Lobby: as salas abertas agora
//
// O jeito de achar uma partida sem ter o código. O código e o QR
// continuam sendo o atalho de quem está vendo o telão; o lobby é
// para quem chegou procurando o que jogar.
//
// Cada sala diz quem pode entrar:
//   Pública                 entra com um clique
//   Privada · com senha     entra quem souber a senha — pelo lobby,
//                           pelo código ou pelo QR, sempre com ela
//
// O servidor não manda o código de uma sala privada: a senha certa é
// trocada por ele em POST /api/salas/lobby/:id/entrar.
//
// Usado pela tela "Salas abertas" do catálogo (index.html), que abre
// pelo botão do topo.
// ============================================================

import { artePorCategoria, coresDaCategoria } from "./capas.js";

// Os nomes das categorias, para a busca achar "Geografia" e para a
// capa saber o que desenhar quando o quiz não tem foto.
const CATEGORIAS = {
  geral: "Geral", anime: "Anime", games: "Games", filmes: "Filmes",
  musica: "Música", esportes: "Esportes", historia: "História",
  ciencia: "Ciência", tecnologia: "Tecnologia", educacao: "Educação",
  geografia: "Geografia", natureza: "Natureza", culinaria: "Culinária"
};

/** Sem acento e em minúsculas: "Ciência" acha com "ciencia". */
const simples = (texto) => String(texto ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** O que a busca olha em cada sala. */
function textoDaBusca(sala) {
  return simples([
    sala.titulo ?? "Quiz fora do catálogo",
    sala.apresentador ?? "Anônimo",
    CATEGORIAS[sala.categoria] ?? "",
    sala.tema ?? "",
    ...(sala.etiquetas ?? [])
  ].join(" "));
}

// De quanto em quanto tempo a lista se atualiza. Sala nova aparece,
// sala que começou muda de "na espera" para "jogando".
const INTERVALO_MS = 5000;

/**
 * Desenha o lobby em `caixa` e o mantém atualizado enquanto ela
 * estiver na tela.
 *
 *   titulo      cabeçalho da seção (null: sem cabeçalho)
 *   aoEscolher  recebe o código da sala escolhida e, na privada, a
 *               senha que acabou de ser conferida. Sem ele, vai para
 *               a tela do jogador com o código preenchido.
 *   busca       um campo de texto que filtra a lista enquanto se digita
 */
export function montarLobby(caixa, { titulo = "Salas abertas agora", aoEscolher = irParaSala, busca = null } = {}) {
  caixa.classList.add("lobby");
  caixa.replaceChildren();
  escolher = aoEscolher;

  const cabecalho = document.createElement("div");
  cabecalho.className = "cabecalho-fileira";
  if (titulo) {
    const h2 = document.createElement("h2");
    h2.className = "titulo-secao-catalogo";
    h2.textContent = titulo;
    cabecalho.append(h2);
  }

  const lista = document.createElement("ul");
  lista.className = "lista-lobby";
  lista.setAttribute("aria-live", "polite");

  const vazio = document.createElement("p");
  vazio.className = "vazio-lobby escondido";

  caixa.append(...(titulo ? [cabecalho] : []), lista, vazio);

  let ultimo = "";
  let todas = [];

  /** Desenha as salas que passam pela busca. */
  function desenhar() {
    const termo = simples(busca?.value.trim());
    const visiveis = termo ? todas.filter((s) => textoDaBusca(s).includes(termo)) : todas;

    lista.replaceChildren(...visiveis.map(desenharSala));
    vazio.classList.toggle("escondido", visiveis.length > 0);
    vazio.textContent = todas.length === 0
      ? "Nenhuma sala aberta agora. Para abrir uma, escolha um quiz no catálogo e clique em “▶ Abrir sala”."
      : "Nenhuma sala encontrada para essa busca.";
  }

  busca?.addEventListener("input", desenhar);

  async function atualizar() {
    // Fora da tela (aba escondida, ou a pessoa já está jogando),
    // não há por que perguntar ao servidor.
    if (document.hidden || caixa.offsetParent === null) return;

    try {
      const resposta = await fetch("/api/salas");
      if (!resposta.ok) return;
      const { salas } = await resposta.json();

      // Mesma lista de antes: não redesenha, para não tirar o foco
      // de quem está com o Tab num botão.
      const assinatura = JSON.stringify(salas);
      if (assinatura === ultimo) return;
      ultimo = assinatura;

      todas = salas;
      desenhar();
    } catch {
      // Sem rede, a lista fica como estava; a próxima volta tenta de novo.
    }
  }

  atualizar();
  setInterval(atualizar, INTERVALO_MS);
  document.addEventListener("visibilitychange", atualizar);

  return { atualizar };
}

/** Como a sala aparece para quem entra: o texto e o ícone. */
function acessoDa(sala) {
  if (sala.publica) return { classe: "publica", texto: "Pública" };
  return { classe: "privada", texto: "Privada · com senha" };
}

function desenharSala(sala) {
  const item = document.createElement("li");
  item.className = "sala-lobby";

  // A cor da categoria, como nas capas do catálogo. Fora do
  // catálogo não há categoria para mostrar: fica a cor neutra.
  const [escura, clara] = coresDaCategoria(sala.categoria ?? "geral");
  item.style.setProperty("--cor-sala", sala.categoria ? clara : "var(--borda)");
  item.style.setProperty("--cor-sala-escura", sala.categoria ? escura : "var(--superficie)");

  const corpo = document.createElement("div");
  corpo.className = "corpo-sala-lobby";

  item.append(capaDaSala(sala));

  const linha = document.createElement("div");
  linha.className = "linha-sala-lobby";

  const nome = document.createElement("strong");
  nome.className = "titulo-sala-lobby";
  // Título de quiz fora do catálogo não aparece: a moderação não o viu.
  nome.textContent = sala.titulo ?? "Quiz fora do catálogo";
  if (!sala.titulo) nome.classList.add("sem-titulo");

  const acesso = acessoDa(sala);
  const selo = document.createElement("span");
  selo.className = `selo-acesso ${acesso.classe}`;
  selo.textContent = (sala.publica ? "🔓 " : "🔒 ") + acesso.texto;

  // Quantos estão na sala e quantos cabem: "3/10". Cheia, avisa.
  const lotacao = document.createElement("span");
  lotacao.className = "lotacao-sala" + (estaCheia(sala) ? " cheia" : "");
  lotacao.textContent = estaCheia(sala) ? `Cheia · ${sala.jogadores}/${sala.limite}` : `👥 ${sala.jogadores}/${sala.limite}`;
  lotacao.title = `${sala.jogadores} de ${sala.limite} lugares ocupados`;

  linha.append(nome, selo, lotacao);

  const meta = document.createElement("div");
  meta.className = "meta-sala-lobby";
  const quem = sala.sua ? "Sua sala" : `por ${sala.apresentador ?? "Anônimo"}`;
  const momento = sala.fase === "aguardando"
    ? "na espera"
    : `jogando · pergunta ${sala.pergunta ?? "?"}${sala.totalPerguntas ? ` de ${sala.totalPerguntas}` : ""}`;
  meta.textContent = `${quem} · ${momento}`;

  corpo.append(linha, meta);
  item.append(corpo, botaoDaSala(sala));
  return item;
}

/**
 * A capa, pequena, para bater o olho e saber o tema: a foto do quiz;
 * sem foto (ou com o endereço quebrado), o desenho da categoria, como
 * no catálogo. Quiz fora do catálogo não mostra capa nenhuma — ela
 * também não passou pela moderação.
 */
function capaDaSala(sala) {
  const capa = document.createElement("div");
  capa.className = "capa-sala-lobby";
  capa.setAttribute("aria-hidden", "true");

  if (!sala.categoria) {
    capa.classList.add("sem-capa");
    capa.textContent = "?";
    return capa;
  }

  // SVG montado por nós (capas.js), sem texto de usuário dentro.
  const desenhar = () => capa.insertAdjacentHTML("beforeend", artePorCategoria(sala.categoria));

  if (sala.imagemUrl) {
    const foto = document.createElement("img");
    foto.src = sala.imagemUrl;
    foto.alt = "";
    foto.loading = "lazy";
    foto.addEventListener("error", () => {
      foto.remove();
      desenhar();
    });
    capa.append(foto);
  } else {
    desenhar();
  }
  return capa;
}

function botaoDaSala(sala) {
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "botao-entrar-lobby";

  if (sala.sua) {
    botao.textContent = "Você apresenta";
    botao.disabled = true;
    botao.classList.add("discreto");
    return botao;
  }

  if (estaCheia(sala)) {
    botao.textContent = "Cheia";
    botao.disabled = true;
    botao.classList.add("discreto");
    return botao;
  }

  // Um botão só, "Entrar", em toda sala: o selo ao lado já diz o que
  // ela pede, e o clique pede isso. Pública entra; privada, pergunta a
  // senha.
  botao.textContent = "Entrar";
  if (sala.publica) botao.addEventListener("click", () => escolher(sala.codigo));
  else botao.addEventListener("click", () => pedirSenha(sala));
  return botao;
}

function estaCheia(sala) {
  return sala.limite > 0 && sala.jogadores >= sala.limite;
}

/** O que fazer com a sala escolhida (ver montarLobby). */
let escolher = irParaSala;

/**
 * Leva à tela do jogador com o código preenchido — o mesmo caminho
 * do QR: falta só o apelido (ou, com conta, confirmar).
 */
function irParaSala(codigo) {
  location.href = `jogar.html?codigo=${encodeURIComponent(codigo)}`;
}

/**
 * Janela da senha. Senha errada não fecha a janela: mostra o erro e
 * deixa tentar de novo (o servidor limita as tentativas).
 */
function pedirSenha(sala) {
  const janela = document.createElement("dialog");
  janela.className = "janela janela-senha-sala";

  const formulario = document.createElement("form");

  const h2 = document.createElement("h2");
  h2.textContent = "Sala privada";

  const sobre = document.createElement("p");
  sobre.className = "subtitulo";
  sobre.textContent = `${sala.titulo ?? "Quiz fora do catálogo"} · por ${sala.apresentador ?? "Anônimo"}. ` +
    "Peça a senha a quem está apresentando.";

  const erro = document.createElement("div");
  erro.className = "erro escondido";

  const rotulo = document.createElement("label");
  rotulo.textContent = "Senha da sala";
  const campo = document.createElement("input");
  campo.type = "password";
  campo.required = true;
  campo.maxLength = 40;
  campo.autocomplete = "off";
  rotulo.htmlFor = campo.id = `senha-sala-${sala.id}`;

  const botoes = document.createElement("div");
  botoes.className = "botoes-confirmar";
  const cancelar = document.createElement("button");
  cancelar.type = "button";
  cancelar.className = "discreto";
  cancelar.textContent = "Cancelar";
  cancelar.addEventListener("click", () => janela.close());
  const entrar = document.createElement("button");
  entrar.type = "submit";
  entrar.textContent = "Entrar";
  botoes.append(cancelar, entrar);

  formulario.append(h2, sobre, erro, rotulo, campo, botoes);
  janela.append(formulario);

  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    erro.classList.add("escondido");
    entrar.disabled = true;

    try {
      const resposta = await fetch(`/api/salas/lobby/${encodeURIComponent(sala.id)}/entrar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ senha: campo.value })
      });
      const dados = await resposta.json().catch(() => null);
      if (!resposta.ok) throw new Error(dados?.erro ?? "Não deu para entrar nesta sala");
      janela.close();
      // A senha segue junto: quem entra de verdade é a página do jogador,
      // e o servidor confere de novo lá.
      escolher(dados.codigo, campo.value.trim());
    } catch (e) {
      erro.textContent = e.message === "Failed to fetch" ? "Não consegui falar com o servidor" : e.message;
      erro.classList.remove("escondido");
      entrar.disabled = false;
      campo.select();
    }
  });

  janela.addEventListener("close", () => janela.remove());
  document.body.append(janela);
  janela.showModal();
  campo.focus();
}
