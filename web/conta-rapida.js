// ============================================================
// Criar conta (ou entrar) sem sair da página
//
//   const usuario = await pedirContaNaJanela({ titulo, texto });
//
// Para quem está no meio de algo — um quiz montado sem conta — e
// precisa de uma conta para continuar. Ir para a tela de login
// perderia o que está na tela; aqui a janela abre por cima, e a
// página segue de onde estava, já com a sessão aberta.
//
// Devolve o usuário (criou a conta ou entrou), "sair" (escolheu o
// botão `sair`, quando há um) ou null (fechou: continua sem conta).
// ============================================================

export function pedirContaNaJanela({ titulo, texto = "", sair = null, ficar = "Continuar sem conta" }) {
  return new Promise((resolver) => {
    let criando = true;
    let resposta = null;

    const janela = document.createElement("dialog");
    janela.className = "janela janela-conta";

    const h2 = document.createElement("h2");
    h2.textContent = titulo;
    const p = document.createElement("p");
    p.className = "subtitulo";
    p.textContent = texto;

    const erro = document.createElement("div");
    erro.className = "erro escondido";
    erro.setAttribute("role", "alert");

    const formulario = document.createElement("form");
    formulario.noValidate = true;

    const campo = (rotulo, id, tipo, autocompletar) => {
      const bloco = document.createElement("div");
      const label = document.createElement("label");
      label.htmlFor = id;
      label.textContent = rotulo;
      const input = document.createElement("input");
      input.id = id;
      input.type = tipo;
      input.autocomplete = autocompletar;
      bloco.append(label, input);
      return { bloco, input };
    };

    const nome = campo("Nome", "conta-rapida-nome", "text", "nickname");
    nome.input.maxLength = 80;
    nome.input.placeholder = "Como você vai aparecer no ranking";
    const email = campo("E-mail", "conta-rapida-email", "email", "email");
    const senha = campo("Senha", "conta-rapida-senha", "password", "new-password");

    const enviar = document.createElement("button");
    enviar.type = "submit";
    enviar.className = "largo";

    const trocar = document.createElement("button");
    trocar.type = "button";
    trocar.className = "trocar-modo-conta";

    formulario.append(nome.bloco, email.bloco, senha.bloco, enviar, trocar);

    const botoes = document.createElement("div");
    botoes.className = "botoes-confirmar";
    const ficarAqui = document.createElement("button");
    ficarAqui.type = "button";
    ficarAqui.className = "discreto";
    ficarAqui.textContent = ficar;
    ficarAqui.addEventListener("click", () => janela.close());
    botoes.append(ficarAqui);

    if (sair) {
      const sairSemSalvar = document.createElement("button");
      sairSemSalvar.type = "button";
      sairSemSalvar.className = "discreto perigo";
      sairSemSalvar.textContent = sair;
      sairSemSalvar.addEventListener("click", () => {
        resposta = "sair";
        janela.close();
      });
      botoes.append(sairSemSalvar);
    }

    function modo(criar) {
      criando = criar;
      nome.bloco.classList.toggle("escondido", !criar);
      senha.input.autocomplete = criar ? "new-password" : "current-password";
      enviar.textContent = criar ? "Criar conta" : "Entrar";
      trocar.textContent = criar ? "Já tenho conta: entrar" : "Não tenho conta: criar uma";
      erro.classList.add("escondido");
    }
    trocar.addEventListener("click", () => modo(!criando));
    modo(true);

    formulario.addEventListener("submit", async (evento) => {
      evento.preventDefault();
      erro.classList.add("escondido");
      enviar.disabled = true;

      try {
        // Criar conta já devolve a sessão aberta (o cookie vem na mesma
        // resposta), como entrar: os dois terminam com o usuário logado.
        const corpo = criando
          ? { nome: nome.input.value, email: email.input.value, senha: senha.input.value }
          : { email: email.input.value, senha: senha.input.value };
        const retorno = await fetch(criando ? "/api/usuarios" : "/api/sessoes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(corpo)
        });
        const dados = await retorno.json().catch(() => null);
        if (!retorno.ok) throw new Error(dados?.erro ?? "Não deu certo. Tente de novo.");

        resposta = dados?.usuario ?? {};
        janela.close();
      } catch (falha) {
        erro.textContent = falha.message;
        erro.classList.remove("escondido");
      } finally {
        enviar.disabled = false;
      }
    });

    janela.append(h2, p, erro, formulario, botoes);

    // Esc ou "continuar sem conta": null.
    janela.addEventListener("close", () => {
      janela.remove();
      resolver(resposta);
    });

    document.body.append(janela);
    janela.showModal();
    (criando ? nome.input : email.input).focus();
  });
}
