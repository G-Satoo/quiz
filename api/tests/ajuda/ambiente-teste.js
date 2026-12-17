// ============================================================
// Ambiente dos testes de integração
//
// PRECISA ser o primeiro import de todo arquivo de teste de
// integração. Não é preferência de estilo: pool.js e redis.js
// leem as variáveis de ambiente no momento em que são
// carregados, e os imports de um módulo ESM são avaliados na
// ordem em que aparecem. Se o import do app vier antes deste, a
// conexão já terá nascido apontando para o banco de
// desenvolvimento — e os testes apagariam os seus dados.
//
// Sobe os containers de teste com:
//   docker compose --profile teste up -d db-teste redis-teste
// ============================================================

// Portas 5436 e 6381: os containers do profile "teste", que
// nascem vazios a cada restart.
process.env.DATABASE_URL =
  process.env.DATABASE_URL_TESTE ||
  "postgres://quiz:quiz123@localhost:5438/quiz_teste";

process.env.REDIS_URL = process.env.REDIS_URL_TESTE || "redis://localhost:6383";

process.env.DATABASE_SSL = "false";

// Todo mundo respondeu: no jogo, a pergunta ainda fica 3 segundos
// aberta para quem quiser trocar. Aqui, 300 ms — dá para testar a
// troca nessa folga sem cada pergunta da suíte esperar 3 segundos.
process.env.FOLGA_TODOS_RESPONDERAM_MS = "300";

// O resultado fica 8 segundos na tela antes da próxima pergunta (a
// partida anda sozinha). Aqui, 300 ms. O teste que precisa olhar o
// resultado com calma estica a pausa só para ele (partida.ritmo).
process.env.PAUSA_RESULTADO_MS = "300";

// Quem apresenta tem 30 segundos para voltar antes de a sala passar
// para outra pessoa. Aqui, 1,5 s: os testes que reconectam fazem isso
// na hora, e os que esperam a sala passar adiante não demoram.
process.env.TOLERANCIA_APRESENTADOR_MS = "1500";
process.env.COOKIE_SEGURO = "false";

// Os testes NUNCA chamam a IA de verdade: sem chave, sem cota,
// sem internet, sem resposta diferente a cada execução. Um teste
// que depende de um modelo de linguagem não testa o seu código —
// testa o humor do modelo naquele dia.
process.env.IA_PROVEDOR = "falso";

// Trava de segurança: se por algum motivo a URL apontar para o
// banco de desenvolvimento, é melhor o teste nem começar do que
// truncar tabelas que têm dados de verdade.
if (!process.env.DATABASE_URL.includes("_teste")) {
  console.error(
    "\nERRO: os testes de integração só rodam contra um banco com " +
    "'_teste' no nome.\nURL recebida: " + process.env.DATABASE_URL + "\n"
  );
  process.exit(1);
}
