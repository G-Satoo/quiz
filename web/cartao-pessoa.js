// ============================================================
// O cartãozinho de uma pessoa: foto, nome, números e o link para
// o perfil
//
// Abre por cima da página, perto de quem foi clicado, sem sair
// dela — no catálogo (o autor de um quiz) e na partida (quem está
// jogando). No celular vira uma folha presa embaixo, que é onde o
// polegar alcança.
//
//   abrirCartaoPessoa(usuarioId, ancora, { meu, novaAba })
//
// `novaAba`: o "Ver perfil" abre em outra aba. Na partida, sair da
// página seria sair do jogo.
// ============================================================

import { fundoDoPerfil, montarAvatar } from "./avatar.js";

const CATEGORIAS = {
  geral: "Geral", anime: "Anime", games: "Games", filmes: "Filmes",
  musica: "Música", esportes: "Esportes", historia: "História",
  ciencia: "Ciência", tecnologia: "Tecnologia", educacao: "Educação",
  geografia: "Geografia", natureza: "Natureza", culinaria: "Culinária"
};

// Um perfil não muda enquanto a página está aberta: clicar na mesma
// pessoa de novo não precisa perguntar ao servidor outra vez.
const perfisCarregados = new Map();
let ancoraDoCartao = null;

/** A caixa do cartão: a da página, se ela tiver uma; senão, uma nova. */
function caixaDoCartao() {
  let caixa = document.getElementById("cartao-autor");
  if (!caixa) {
    caixa = document.createElement("div");
    caixa.id = "cartao-autor";
    caixa.className = "cartao-autor escondido";
    caixa.setAttribute("role", "dialog");
    caixa.setAttribute("aria-label", "Perfil da pessoa");
    document.body.append(caixa);
  }
  return caixa;
}

export function fecharCartaoPessoa() {
  caixaDoCartao().classList.add("escondido");
  ancoraDoCartao = null;
}

/**
 * Põe o cartão logo abaixo do ícone (ou acima, se não couber), sem
 * sair da tela.
 */
function posicionarCartao() {
  const caixa = caixaDoCartao();
  if (!ancoraDoCartao) return;

  if (innerWidth < 520) {
    caixa.style.left = caixa.style.top = "";
    caixa.classList.add("folha");
    return;
  }

  caixa.classList.remove("folha");
  const alvo = ancoraDoCartao.getBoundingClientRect();

  // O ícone saiu da tela (rolagem): o cartão ficaria apontando
  // para o nada.
  if (alvo.bottom < 0 || alvo.top > innerHeight) return fecharCartaoPessoa();
  const largura = caixa.offsetWidth;
  const altura = caixa.offsetHeight;

  const esquerda = Math.min(Math.max(8, alvo.left + alvo.width / 2 - largura / 2), innerWidth - largura - 8);
  let topo = alvo.bottom + 8;
  if (topo + altura > innerHeight - 8) topo = Math.max(8, alvo.top - altura - 8);

  caixa.style.left = `${esquerda}px`;
  caixa.style.top = `${topo}px`;
}

function numeroDoCartao(valor, rotulo) {
  const caixa = document.createElement("div");
  caixa.className = "numero-cartao";
  const forte = document.createElement("strong");
  forte.textContent = valor;
  const legenda = document.createElement("span");
  legenda.textContent = rotulo;
  caixa.append(forte, legenda);
  return caixa;
}

export async function abrirCartaoPessoa(usuarioId, ancora, { meu = false, novaAba = false } = {}) {
  const caixa = caixaDoCartao();

  // Clicar no mesmo ícone com o cartão aberto fecha.
  if (ancoraDoCartao === ancora) return fecharCartaoPessoa();

  ancoraDoCartao = ancora;
  caixa.replaceChildren(Object.assign(document.createElement("p"), {
    className: "carregando-cartao",
    textContent: "Carregando…"
  }));
  caixa.classList.remove("escondido");
  posicionarCartao();

  try {
    let usuario = perfisCarregados.get(usuarioId);
    if (!usuario) {
      const resposta = await fetch(`/api/usuarios/${encodeURIComponent(usuarioId)}`);
      const dados = await resposta.json().catch(() => null);
      if (!resposta.ok) throw new Error(dados?.erro ?? "Não consegui carregar o perfil");
      usuario = dados.usuario;
      perfisCarregados.set(usuarioId, usuario);
    }

    // A pessoa pode ter clicado em outro ícone enquanto carregava.
    if (ancoraDoCartao !== ancora) return;

    const avatar = montarAvatar(usuario.nome, "avatar avatar-cartao", usuario.foto, usuario.cor);

    // A faixa do topo é o banner do perfil da pessoa: a imagem de
    // fundo que ela escolheu, ou a cor dela.
    const faixa = document.createElement("div");
    faixa.className = "faixa-cartao";
    faixa.style.background = fundoDoPerfil(usuario);

    const bio = document.createElement("p");
    bio.className = "bio-cartao";
    bio.textContent = usuario.bio ?? "";
    bio.hidden = !usuario.bio;

    const nome = document.createElement("strong");
    nome.className = "nome-cartao";
    nome.textContent = usuario.nome; // texto, nunca innerHTML

    const desde = document.createElement("span");
    desde.className = "desde-cartao";
    desde.textContent = "no quiz desde " +
      new Date(usuario.criado_em).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

    const numeros = document.createElement("div");
    numeros.className = "numeros-cartao";
    numeros.append(
      numeroDoCartao(usuario.quizzes.toLocaleString("pt-BR"), "quizzes"),
      numeroDoCartao(usuario.acessos.toLocaleString("pt-BR"), "acessos"),
      numeroDoCartao(usuario.nota === null ? "—" : "★ " + usuario.nota.toFixed(1).replace(".", ","), "nota"),
      numeroDoCartao(usuario.partidas.toLocaleString("pt-BR"), "partidas"),
      numeroDoCartao(usuario.pontos.toLocaleString("pt-BR"), "pontos"),
      numeroDoCartao(usuario.vitorias.toLocaleString("pt-BR"), "vitórias")
    );

    const extras = document.createElement("div");
    extras.className = "extras-cartao";

    if (usuario.quiz_destaque) {
      const linha = document.createElement("p");
      linha.append("Mais acessado: ");
      const link = document.createElement("a");
      link.href = `quiz.html?id=${usuario.quiz_destaque.id}`;
      if (novaAba) link.target = "_blank";
      link.textContent = usuario.quiz_destaque.titulo;
      linha.append(link);
      extras.append(linha);
    }

    if (usuario.categoria_favorita) {
      const linha = document.createElement("p");
      linha.textContent = `Cria mais sobre: ${CATEGORIAS[usuario.categoria_favorita] ?? usuario.categoria_favorita}`;
      extras.append(linha);
    }

    const verPerfil = document.createElement("a");
    verPerfil.className = "ver-perfil";
    verPerfil.href = meu ? "perfil.html" : `perfil.html?id=${usuario.id}`;
    verPerfil.textContent = meu ? "Ver meu perfil" : "Ver perfil completo";
    if (novaAba) {
      verPerfil.target = "_blank";
      verPerfil.rel = "noopener";
    }

    const corpo = document.createElement("div");
    corpo.className = "corpo-cartao";
    corpo.append(avatar, nome, bio, desde, numeros, extras, verPerfil);

    caixa.replaceChildren(faixa, corpo);
    posicionarCartao();
  } catch (erro) {
    if (ancoraDoCartao !== ancora) return;
    caixa.replaceChildren(Object.assign(document.createElement("p"), {
      className: "carregando-cartao",
      textContent: erro.message
    }));
  }
}

// Fecha com clique fora ou Esc. Ao rolar, acompanha o ícone — e só
// fecha se o ícone sair da tela.
document.addEventListener("click", (evento) => {
  if (ancoraDoCartao && !caixaDoCartao().contains(evento.target)) fecharCartaoPessoa();
});
document.addEventListener("keydown", (evento) => {
  if (evento.key === "Escape" && ancoraDoCartao) fecharCartaoPessoa();
});
addEventListener("scroll", posicionarCartao, { passive: true });
addEventListener("resize", posicionarCartao);
