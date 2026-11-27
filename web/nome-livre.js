// ============================================================
// Nome de conta livre?
//
// O nome da conta é único (migração 024). Em vez de a pessoa só
// descobrir isso ao enviar o formulário, o campo pergunta ao
// servidor enquanto ela digita e avisa embaixo: "Esse nome já está
// em uso". O formulário não envia enquanto o nome estiver ocupado
// (setCustomValidity) — mas quem decide de verdade é o servidor,
// que recusa do mesmo jeito.
// ============================================================

const ESPERA_MS = 350; // não pergunta a cada tecla: só quando a pessoa para

/**
 * Liga a checagem a um campo de nome.
 *
 * `aviso` é o elemento onde a mensagem aparece. `ligado()` diz se a
 * checagem vale agora (no login o campo de nome fica escondido).
 */
export function vigiarNome(campo, aviso, { ligado = () => true } = {}) {
  let espera = null;
  let pedido = 0;

  function limpar() {
    campo.setCustomValidity("");
    aviso.textContent = "";
    aviso.classList.add("escondido");
  }

  async function conferir() {
    const nome = campo.value.trim();
    if (!ligado() || nome.length < 2) return limpar();

    const meu = ++pedido;
    try {
      const resposta = await fetch(`/api/usuarios/nome-disponivel?nome=${encodeURIComponent(nome)}`);
      if (!resposta.ok || meu !== pedido) return;
      const { disponivel } = await resposta.json();
      if (meu !== pedido) return; // a pessoa já digitou outra coisa

      if (disponivel) return limpar();

      const mensagem = "Esse nome já está em uso. Escolha outro.";
      campo.setCustomValidity(mensagem);
      aviso.textContent = mensagem;
      aviso.classList.remove("escondido");
    } catch {
      // Sem resposta, não trava ninguém: o servidor confere ao enviar.
    }
  }

  campo.addEventListener("input", () => {
    clearTimeout(espera);
    campo.setCustomValidity("");
    espera = setTimeout(conferir, ESPERA_MS);
  });

  return { conferir, limpar };
}
