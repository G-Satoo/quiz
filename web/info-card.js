// ============================================================
// A linha de números embaixo do título de um cartão
//
// "10 perguntas · 13 acessos · ★ 3,7" escrito por extenso não cabe
// na largura de um cartão: quebrava em duas linhas (às vezes
// separando a estrela da nota), e os cartões da mesma fileira
// ficavam com alturas diferentes. Aqui cada número vira um
// "chip" com um ícone — [? 10] [👤 13] [★ 3,7] —, numa linha só.
// O texto por extenso vai no title (aparece ao passar o mouse) e
// no aria-label, para leitores de tela.
// ============================================================

const ICONES = {
  perguntas:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">' +
    '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.5v.5"/>' +
    '<circle cx="12" cy="17" r=".9" fill="currentColor" stroke="none"/></svg>',
  acessos:
    '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4"/>' +
    '<path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"/></svg>',
  nota:
    '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"/></svg>',
  recorde:
    '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 3h10v3h3v2a5 5 0 0 1-4.3 5A5 5 0 0 1 13 15.9V18h3v3H8v-3h3v-2.1A5 5 0 0 1 8.3 13 5 5 0 0 1 4 8V6h3zm0 5V8H6a3 3 0 0 0 1 2.2zm10 0v2.2A3 3 0 0 0 18 8z"/></svg>'
};

/**
 * Um chip: ícone + valor. `extenso` é o mesmo dado escrito por
 * inteiro ("10 perguntas"), para o title e o leitor de tela.
 */
export function infoCard(tipo, valor, extenso) {
  const chip = document.createElement("span");
  chip.className = `info-card info-${tipo}`;
  chip.title = extenso;
  chip.setAttribute("aria-label", extenso);
  chip.innerHTML = ICONES[tipo] ?? "";
  const texto = document.createElement("span");
  texto.textContent = valor;
  chip.append(texto);
  return chip;
}

/** Os chips de sempre de um quiz: perguntas, e (se pedidos) acessos e nota. */
export function chipsDoQuiz(quiz, { acessos = false, nota = true, formatar = String } = {}) {
  const chips = [
    infoCard("perguntas", quiz.perguntas, `${quiz.perguntas} pergunta${quiz.perguntas === 1 ? "" : "s"}`)
  ];

  if (acessos) {
    chips.push(infoCard("acessos", formatar(quiz.partidas), `${formatar(quiz.partidas)} acesso${quiz.partidas === 1 ? "" : "s"}`));
  }

  if (nota && quiz.avaliacoes > 0 && quiz.nota !== null) {
    const valor = quiz.nota.toFixed(1).replace(".", ",");
    chips.push(infoCard("nota", valor, `nota ${valor} (${quiz.avaliacoes} avaliaç${quiz.avaliacoes === 1 ? "ão" : "ões"})`));
  }

  return chips;
}
