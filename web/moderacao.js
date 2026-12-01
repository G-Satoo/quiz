// ============================================================
// Fila de moderação (administrador), numa janela
//
// Era uma página só para isso. Agora abre por cima de onde a pessoa
// está — pelo menu da conta, no catálogo, ou pelo cartão "Fila de
// moderação" do perfil —, e fechar devolve ao mesmo lugar.
//
// Cada quiz da fila é um item que abre e fecha: fechado, mostra o
// que basta para escolher por onde começar (título, se está fora do
// ar, autor, por que está aqui, quantas denúncias); aberto, tudo que
// é preciso para decidir — o conteúdo inteiro (as bloqueadas também,
// porque podem voltar), o gabarito, as denúncias — e os botões.
//
// A IA ajuda o administrador: diz o que faria ("Sugestão da IA"),
// marca as perguntas que apontou e explica cada denúncia. E o
// administrador pode tirar uma pergunta imprópria sem recusar o
// quiz inteiro.
// ============================================================

import { confirmar } from "./confirmar.js";

async function pedir(metodo, caminho, corpo) {
  const resposta = await fetch(caminho, {
    method: metodo,
    headers: corpo ? { "Content-Type": "application/json" } : {},
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  const dados = resposta.headers.get("content-type")?.includes("json") ? await resposta.json() : null;
  if (!resposta.ok) throw new Error(dados?.erro ?? "Erro inesperado");
  return dados;
}

const MOTIVOS = {
  ofensivo: "Ofensivo ou violento",
  sexual: "Conteúdo sexual",
  odio: "Ódio ou discriminação",
  golpe: "Golpe, propaganda ou link",
  "dados-pessoais": "Dados pessoais",
  imagem: "Imagem imprópria",
  "sem-sentido": "Sem sentido ou spam",
  outro: "Outro"
};

const QUEM = {
  ia: "a IA", admin: "um administrador", denuncias: "as denúncias", anterior: "regra antiga",
  // Na contestação, o motivo guardado é o da recusa contestada.
  contestacao: "recusa contestada"
};

// Os mesmos nomes do editor e do catálogo.
const NOMES_CATEGORIA = {
  geral: "Geral", anime: "Anime", games: "Games", filmes: "Filmes",
  musica: "Música", esportes: "Esportes", historia: "História",
  ciencia: "Ciência", tecnologia: "Tecnologia", educacao: "Educação",
  geografia: "Geografia", natureza: "Natureza", culinaria: "Culinária"
};

const TRIAGEM = {
  procede: "IA: procede",
  duvida: "IA: em dúvida",
  pendente: "IA: ainda analisando…",
  "sem-ia": "IA: não conseguiu analisar — decida sem ajuda"
};

const ROBO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9.5 17h5"/></svg>';

function elemento(tag, classe, texto) {
  const el = document.createElement(tag);
  if (classe) el.className = classe;
  // textContent, nunca innerHTML: TUDO aqui foi escrito por um
  // usuário — e é justamente o conteúdo suspeito de ser malicioso.
  if (texto !== undefined) el.textContent = texto;
  return el;
}

/** Quantos quizzes esperam decisão. Para o selo do menu e o cartão do perfil. */
export async function contarFila() {
  const { fila } = await pedir("GET", "/api/moderacao/fila");
  return fila.length;
}

let janela = null;

function textoDaContagem(n) {
  return n === 0 ? "Nada esperando decisão." : `${n} quiz${n === 1 ? "" : "zes"} esperando decisão`;
}

// ------------------------------------------------------------
// As três abas
//
// Um quiz chega à fila por três caminhos, e o que o administrador
// decide é diferente em cada um — por isso cada aba explica de onde
// vieram e dá nome próprio aos botões.
// ------------------------------------------------------------
const GRUPOS = [
  {
    chave: "aguardando",
    rotulo: "Aguardando aprovação",
    explica: "Nunca foram publicados. Ao analisar, a IA ficou em dúvida (não teve certeza de que era impróprio) e pediu um humano. O autor vê “Em revisão”.",
    publicar: "Publicar",
    recusar: "Recusar"
  },
  {
    chave: "tirados",
    rotulo: "Tirados do ar",
    explica: "Estavam no catálogo e saíram sozinhos depois de três denúncias que a IA achou que procediam. Ninguém vê até você decidir.",
    publicar: "Devolver ao catálogo",
    recusar: "Recusar"
  },
  {
    chave: "contestacoes",
    rotulo: "Contestações",
    explica: "Quizzes recusados cujo autor discorda da recusa. Leia o que ele escreveu e decida de novo; a resposta chega para ele como notificação.",
    publicar: "Aceitar e publicar",
    recusar: "Manter a recusa"
  },
  {
    chave: "no-ar",
    rotulo: "No ar, com denúncia",
    explica: "Continuam no catálogo. Alguém denunciou e a IA achou que pode proceder: confira e decida se ficam.",
    publicar: "Manter no ar",
    recusar: "Tirar do ar"
  }
];

function grupoDe(quiz) {
  if (quiz.situacao === "publicado") return "no-ar";
  if (quiz.moderacao_por === "contestacao") return "contestacoes";
  return quiz.moderacao_por === "denuncias" ? "tirados" : "aguardando";
}

function listaDo(grupo) {
  return janela.querySelector(`.lista-moderacao[data-grupo="${grupo}"]`);
}

function totalNaFila() {
  return janela.querySelectorAll(".item-fila").length;
}

/** Os números nas abas e no topo, e o "nada aqui" da aba aberta. */
function atualizarContagens() {
  for (const g of GRUPOS) {
    const n = listaDo(g.chave).children.length;
    const aba = janela.querySelector(`.aba-fila[data-grupo="${g.chave}"]`);
    aba.querySelector(".numero-aba").textContent = n;
    aba.classList.toggle("sem-itens", n === 0);
  }
  janela.querySelector(".contagem-fila").textContent = textoDaContagem(totalNaFila());
  const ativa = listaDo(janela.grupoAtivo);
  janela.querySelector(".vazio").classList.toggle("escondido", ativa.children.length > 0);
}

function mostrarGrupo(chave) {
  janela.grupoAtivo = chave;
  const grupo = GRUPOS.find((g) => g.chave === chave);
  for (const g of GRUPOS) {
    const ativa = g.chave === chave;
    janela.querySelector(`.aba-fila[data-grupo="${g.chave}"]`).classList.toggle("ativa", ativa);
    janela.querySelector(`.aba-fila[data-grupo="${g.chave}"]`).setAttribute("aria-selected", String(ativa));
    listaDo(g.chave).classList.toggle("escondido", !ativa);
  }
  janela.querySelector(".explica-aba").textContent = grupo.explica;
  atualizarContagens();
}

/**
 * Abre a janela com a fila. `aoMudar(restantes)` é chamado depois de
 * cada decisão — o perfil e o menu atualizam a contagem com ele.
 */
export async function abrirModeracao({ aoMudar } = {}) {
  if (!janela) janela = montarJanela();
  janela.aoMudar = aoMudar ?? null;

  const erro = janela.querySelector(".erro");
  const contagem = janela.querySelector(".contagem-fila");

  for (const g of GRUPOS) listaDo(g.chave).replaceChildren();
  erro.classList.add("escondido");
  janela.querySelector(".vazio").classList.add("escondido");
  contagem.textContent = "Carregando…";
  janela.showModal();

  try {
    const { fila } = await pedir("GET", "/api/moderacao/fila");
    for (const quiz of fila) {
      const grupo = grupoDe(quiz);
      const lista = listaDo(grupo);
      lista.append(desenharItem(quiz, { grupo, aberto: lista.children.length === 0 }));
    }
    // Abre na primeira aba que tem alguma coisa.
    mostrarGrupo(GRUPOS.find((g) => listaDo(g.chave).children.length > 0)?.chave ?? GRUPOS[0].chave);
  } catch (e) {
    contagem.textContent = "";
    erro.textContent = e.message;
    erro.classList.remove("escondido");
  }
}

function montarJanela() {
  const dialogo = elemento("dialog", "janela janela-moderacao");
  dialogo.setAttribute("aria-labelledby", "titulo-moderacao");

  const cabeca = elemento("div", "cabeca-janela cabeca-fila");
  const textos = elemento("div");
  const titulo = elemento("h2", null, "Fila de moderação");
  titulo.id = "titulo-moderacao";
  textos.append(titulo, elemento("p", "contagem-fila"));

  const fechar = elemento("button", "discreto icone", "✕");
  fechar.type = "button";
  fechar.setAttribute("aria-label", "Fechar");
  fechar.addEventListener("click", () => dialogo.close());
  cabeca.append(textos, fechar);

  const abas = elemento("div", "abas-fila");
  abas.setAttribute("role", "tablist");
  const listas = [];
  for (const g of GRUPOS) {
    const aba = elemento("button", "aba-fila");
    aba.type = "button";
    aba.dataset.grupo = g.chave;
    aba.setAttribute("role", "tab");
    aba.append(elemento("span", null, g.rotulo), elemento("span", "numero-aba", "0"));
    aba.addEventListener("click", () => mostrarGrupo(g.chave));
    abas.append(aba);

    const lista = elemento("div", "lista-moderacao escondido");
    lista.dataset.grupo = g.chave;
    listas.push(lista);
  }
  const topo = elemento("div", "topo-fila");
  topo.append(cabeca, abas, elemento("p", "explica-aba"));

  dialogo.append(
    topo,
    elemento("div", "erro escondido"),
    elemento("div", "vazio escondido", "Nada nesta aba. 🎉"),
    ...listas
  );

  // Clique no fundo escuro fecha (o fundo pertence ao próprio dialog).
  dialogo.addEventListener("click", (evento) => {
    if (evento.target === dialogo) dialogo.close();
  });

  document.body.append(dialogo);
  return dialogo;
}

function depoisDeDecidir(item) {
  const lista = item.parentElement;
  item.remove();

  // O próximo da mesma aba já abre: decidir vários seguidos sem
  // clicar em cada um para expandir.
  const proximo = lista.querySelector(".item-fila");
  if (proximo) proximo.open = true;

  atualizarContagens();
  janela.aoMudar?.(totalNaFila());
}

function desenharItem(quiz, { grupo = "aguardando", aberto = false } = {}) {
  const nomes = GRUPOS.find((g) => g.chave === grupo);
  const item = elemento("details", "item-fila");
  item.open = aberto;

  // ----- fechado: o resumo -----
  const resumo = elemento("summary", "resumo-fila");

  const linha = elemento("div", "linha-fila");
  linha.append(elemento("strong", "titulo-fila", quiz.titulo));
  const selo = elemento("span", "selo-situacao", quiz.situacao === "revisao" ? "Fora do ar" : "No ar");
  selo.dataset.situacao = quiz.situacao;
  linha.append(selo);
  if (quiz.denuncias.length > 0) {
    linha.append(elemento("span", "selo-denuncias", `${quiz.denuncias.length} denúncia${quiz.denuncias.length === 1 ? "" : "s"}`));
  }
  const suspeitas = quiz.perguntas.filter((p) => p.suspeita).length;
  if (suspeitas > 0) {
    linha.append(elemento("span", "selo-suspeitas", `${suspeitas} pergunta${suspeitas === 1 ? "" : "s"} apontada${suspeitas === 1 ? "" : "s"}`));
  }

  const meta = elemento("div", "meta-moderacao",
    `por ${quiz.autor ?? "conta removida"} · ${NOMES_CATEGORIA[quiz.categoria] ?? quiz.categoria}` +
    (quiz.moderacao_motivo ? ` · ${QUEM[quiz.moderacao_por] ?? quiz.moderacao_por}: ${quiz.moderacao_motivo}` : ""));

  resumo.append(linha, meta);
  item.append(resumo);

  // ----- aberto: tudo para decidir -----
  const corpo = elemento("div", "corpo-fila");
  const erro = elemento("div", "erro escondido");

  // A contestação do autor: o que ele disse, e a recusa a que responde.
  if (quiz.contestacao) {
    const caixa = elemento("div", "contestacao-moderacao");
    caixa.append(elemento("strong", null, "O autor contesta a recusa"));
    caixa.append(elemento("p", "fala-autor", `“${quiz.contestacao.mensagem}”`));
    if (quiz.contestacao.motivo_recusa) {
      caixa.append(elemento("p", "recusa-anterior", `Recusa anterior: ${quiz.contestacao.motivo_recusa}`));
    }
    // A IA lê em segundo plano; a sugestão dela aparece na próxima vez.
    if (quiz.contestacao.analise === "pendente") {
      caixa.append(elemento("p", "recusa-anterior",
        "A IA ainda está lendo a contestação: a sugestão dela aparece quando você abrir a fila de novo."));
    }
    corpo.append(caixa);
  }

  // O que a IA faria. É sugestão: quem decide é o administrador.
  if (quiz.sugestao) {
    const caixa = elemento("div", "sugestao-ia");
    const icone = elemento("span", "icone-sugestao");
    icone.innerHTML = ROBO;
    const texto = elemento("div");
    texto.append(elemento("strong", null, "Sugestão da IA"), elemento("p", null, quiz.sugestao));
    caixa.append(icone, texto);
    corpo.append(caixa);
  }

  if (quiz.descricao) corpo.append(elemento("p", "descricao-moderacao", quiz.descricao));

  // A mesma capa que a IA viu e que o público veria.
  if (quiz.capa_url) {
    const capa = elemento("img", "capa-moderacao");
    capa.src = quiz.capa_url;
    capa.alt = "Capa do quiz";
    capa.loading = "lazy";
    corpo.append(capa);
  }

  if (quiz.denuncias.length > 0) {
    const caixa = elemento("div", "denuncias-moderacao");
    caixa.append(elemento("strong", null, `${quiz.denuncias.length} denúncia(s) aberta(s)`));
    const lista = elemento("ul");
    for (const d of quiz.denuncias) {
      const li = elemento("li", null, MOTIVOS[d.motivo] + (d.detalhe ? ` — “${d.detalhe}”` : ""));
      if (d.triagem) {
        li.append(elemento("span", `nota-triagem triagem-${d.triagem}`,
          `${TRIAGEM[d.triagem] ?? d.triagem}${d.triagem_motivo ? ": " + d.triagem_motivo : ""}`));
      }
      lista.append(li);
    }
    caixa.append(lista);
    corpo.append(caixa);
  }

  const contagem = elemento("p", "contagem-perguntas");
  const perguntas = elemento("ol", "perguntas-moderacao");

  function contar() {
    const ativas = quiz.perguntas.filter((p) => p.ativa).length;
    contagem.textContent = `${ativas} pergunta${ativas === 1 ? "" : "s"} no jogo`;
  }

  for (const p of quiz.perguntas) {
    const li = elemento("li", [p.ativa ? "" : "bloqueada", p.suspeita ? "suspeita" : ""].join(" ").trim() || null);

    const topo = elemento("div", "topo-pergunta-moderacao");
    topo.append(elemento("div", "enunciado-moderacao", p.enunciado + (p.ativa ? "" : "  (bloqueada)")));

    // Tirar só esta pergunta, sem recusar o quiz inteiro. Apaga de
    // vez: bloqueada, o autor poderia pôr de volta no jogo.
    const remover = elemento("button", "remover-pergunta", "Remover");
    remover.type = "button";
    remover.addEventListener("click", async () => {
      const ok = await confirmar({
        titulo: "Remover esta pergunta?",
        texto: `“${p.enunciado}” sai do quiz de vez. O resto continua como está.`,
        sim: "Remover",
        nao: "Cancelar"
      });
      if (!ok) return;

      remover.disabled = true;
      erro.classList.add("escondido");
      try {
        const { quiz: novo } = await pedir("DELETE", `/api/moderacao/${quiz.id}/perguntas/${p.id}`, { versao: quiz.versao });
        quiz.versao = novo.versao;
        quiz.perguntas = quiz.perguntas.filter((x) => x.id !== p.id);
        li.remove();
        contar();
      } catch (e) {
        erro.textContent = e.message;
        erro.classList.remove("escondido");
        remover.disabled = false;
      }
    });
    topo.append(remover);
    li.append(topo);

    if (p.suspeita) li.append(elemento("span", "marca-suspeita", "apontada pela IA"));

    const alternativas = elemento("ul");
    for (const a of p.alternativas) {
      alternativas.append(elemento("li", a.correta ? "certa" : null, (a.correta ? "✓ " : "") + a.texto));
    }
    li.append(alternativas);
    perguntas.append(li);
  }
  contar();
  corpo.append(contagem, perguntas);

  // ----- decidir -----
  const acoes = elemento("div", "acoes-moderacao");

  // O título no catálogo. Renomear serve ao quiz que só envelheceu
  // ("de hoje" vira "em 2024"): as respostas ficam como estão. A IA
  // propõe quando é o caso; o administrador confere. Vale ao
  // publicar (ou devolver) — recusado, o quiz nem está no catálogo.
  const rotuloTitulo = elemento("label", "rotulo-recado", "Título no catálogo");
  const campoTitulo = elemento("input", "campo-titulo-moderacao");
  campoTitulo.type = "text";
  campoTitulo.maxLength = 140;
  campoTitulo.value = quiz.titulo_sugerido ?? quiz.titulo;
  rotuloTitulo.htmlFor = campoTitulo.id = `titulo-fila-${quiz.id}`;
  if (quiz.titulo_sugerido) {
    rotuloTitulo.append(elemento("span", "escrito-pela-ia", `sugerido pela IA — era “${quiz.titulo}”`));
  }
  const motivo = elemento("textarea");
  motivo.rows = 3;
  motivo.maxLength = 300;
  motivo.placeholder = "Motivo para o autor (obrigatório para recusar)";

  // O recado que a IA escreveu, já de acordo com a sugestão dela:
  // concordando, é só enviar; senão, edita ou apaga.
  const rotuloMotivo = elemento("label", "rotulo-recado", "Recado para o autor");
  if (quiz.recado) {
    motivo.value = quiz.recado;
    rotuloMotivo.append(elemento("span", "escrito-pela-ia", "escrito pela IA — revise antes de enviar"));
  }

  // Os mesmos dois caminhos, com o nome do que fazem nesta aba.
  const aprovar = elemento("button", null, nomes.publicar);
  const recusar = elemento("button", "perigo", nomes.recusar);
  aprovar.type = recusar.type = "button";

  async function decidir(decisao) {
    aprovar.disabled = recusar.disabled = true;
    erro.classList.add("escondido");
    try {
      // A versão vai junto: se o autor editou depois que a fila
      // abriu, o servidor recusa — não se aprova o que não se leu.
      const titulo = campoTitulo.value.trim();
      await pedir("POST", `/api/moderacao/${quiz.id}`, {
        decisao,
        motivo: motivo.value.trim() || undefined,
        versao: quiz.versao,
        // Só se mudou: o mesmo título não é renomear.
        ...(decisao === "publicar" && titulo !== quiz.titulo ? { titulo } : {})
      });
      depoisDeDecidir(item);
    } catch (e) {
      erro.textContent = e.message;
      erro.classList.remove("escondido");
      aprovar.disabled = recusar.disabled = false;
    }
  }

  aprovar.addEventListener("click", () => decidir("publicar"));
  recusar.addEventListener("click", () => decidir("recusar"));

  const botoes = elemento("div", "botoes-moderacao");
  botoes.append(aprovar, recusar);
  acoes.append(erro, rotuloTitulo, campoTitulo, rotuloMotivo, motivo, botoes);
  corpo.append(acoes);

  item.append(corpo);
  return item;
}
