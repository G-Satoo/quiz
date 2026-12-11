// ============================================================
// Semeia o banco com a conta de demonstração e um quiz dela
//
// Rode com:  npm run semear
//
// A conta demo é REAPROVEITADA se já existir: ela continua
// administradora, com a foto, as notificações e os quizzes que já
// tem (os do catálogo, inclusive). Só o quiz de exemplo abaixo é
// refeito — o rascunho anterior com o mesmo título sai e entra o
// novo. Assim dá para rodar de novo a qualquer momento, antes ou
// depois do semear:catalogo, sem estragar nada.
//
// O quiz fica como RASCUNHO: não aparece no catálogo, e a sala dele
// é sempre privada, com senha. Tem 10 perguntas, o mínimo para abrir
// sala (MIN_PERGUNTAS) — com menos, o painel mostra "Incompleto". É
// o rascunho que o semear:salas usa para a sala "sem título" do lobby.
// ============================================================

import "dotenv/config";

import { pool } from "../db/pool.js";
import { gerarHash } from "../src/servicos/senha.js";

const EMAIL = "demo@quiz.dev";
const SENHA = "demo12345";

const QUIZ = {
  titulo: "Conhecimentos gerais",
  descricao: "Um quiz de exemplo, para testar a partida ao vivo",
  perguntas: [
    {
      enunciado: "Qual é a capital do Brasil?",
      segundos: 15,
      alternativas: ["Brasília", "São Paulo", "Rio de Janeiro", "Salvador"],
      correta: 0
    },
    {
      enunciado: "Quem escreveu 'Grande Sertão: Veredas'?",
      segundos: 20,
      alternativas: ["Machado de Assis", "Guimarães Rosa", "Clarice Lispector", "Jorge Amado"],
      correta: 1
    },
    {
      enunciado: "Qual destes NÃO é um banco de dados relacional?",
      segundos: 20,
      alternativas: ["PostgreSQL", "MySQL", "MongoDB", "SQLite"],
      correta: 2
    },
    {
      enunciado: "Em que ano a seleção brasileira ganhou a primeira Copa?",
      segundos: 15,
      alternativas: ["1950", "1958", "1962", "1970"],
      correta: 1
    },
    {
      enunciado: "O que o cabeçalho HTTP 'Referer' informa?",
      segundos: 25,
      alternativas: [
        "O endereço de IP de quem acessou",
        "A página de onde a pessoa veio",
        "O navegador usado",
        "A data da requisição"
      ],
      correta: 1
    },
    {
      enunciado: "Quantos lados tem um hexágono?",
      segundos: 15,
      alternativas: ["Cinco", "Seis", "Sete", "Oito"],
      correta: 1
    },
    {
      enunciado: "Qual é o maior oceano da Terra?",
      segundos: 15,
      alternativas: ["Atlântico", "Índico", "Pacífico", "Ártico"],
      correta: 2
    },
    {
      enunciado: "Que gás as plantas tiram do ar para fazer a fotossíntese?",
      segundos: 20,
      alternativas: ["Oxigênio", "Gás carbônico", "Nitrogênio", "Hélio"],
      correta: 1
    },
    {
      enunciado: "Quem pintou a 'Mona Lisa'?",
      segundos: 15,
      alternativas: ["Michelangelo", "Rafael", "Leonardo da Vinci", "Caravaggio"],
      correta: 2
    },
    {
      enunciado: "Em HTML, qual tag cria um link?",
      segundos: 20,
      alternativas: ["<a>", "<link>", "<href>", "<url>"],
      correta: 0
    }
  ]
};

async function semear() {
  const cliente = await pool.connect();

  try {
    await cliente.query("BEGIN");

    // Apagar e recriar a conta levaria junto o papel de
    // administrador e deixaria os quizzes dela no catálogo como
    // "autor desconhecido". Por isso: reaproveita, e só cria se
    // não existir. A senha volta a ser a de demonstração.
    const { rows: usuarios } = await cliente.query(
      `INSERT INTO usuarios (nome, email, senha_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET senha_hash = EXCLUDED.senha_hash
       RETURNING id`,
      ["Apresentador Demo", EMAIL, await gerarHash(SENHA)]
    );
    const usuarioId = usuarios[0].id;

    // Só o exemplo de uma rodada anterior. Um quiz com o mesmo
    // título que já foi publicado fica: ali já tem partida e nota.
    await cliente.query(
      "DELETE FROM quizzes WHERE usuario_id = $1 AND titulo = $2 AND situacao <> 'publicado'",
      [usuarioId, QUIZ.titulo]
    );

    const { rows: quizzes } = await cliente.query(
      `INSERT INTO quizzes (usuario_id, titulo, descricao, tema)
       VALUES ($1, $2, $3, $2) RETURNING id`,
      [usuarioId, QUIZ.titulo, QUIZ.descricao]
    );

    for (const [ordem, pergunta] of QUIZ.perguntas.entries()) {
      const { rows: criadas } = await cliente.query(
        `INSERT INTO perguntas (quiz_id, ordem, enunciado, segundos)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [quizzes[0].id, ordem, pergunta.enunciado, pergunta.segundos]
      );

      for (const [posicao, texto] of pergunta.alternativas.entries()) {
        await cliente.query(
          `INSERT INTO alternativas (pergunta_id, ordem, texto, correta)
           VALUES ($1, $2, $3, $4)`,
          [criadas[0].id, posicao, texto, posicao === pergunta.correta]
        );
      }
    }

    await cliente.query("COMMIT");

    console.log(`Rascunho "${QUIZ.titulo}" criado com ${QUIZ.perguntas.length} perguntas.`);
    console.log(`\nEntre no painel com:\n  e-mail: ${EMAIL}\n  senha:  ${SENHA}\n`);
  } catch (erro) {
    await cliente.query("ROLLBACK");
    throw erro;
  } finally {
    cliente.release();
  }
}

try {
  await semear();
} catch (erro) {
  const detalhe = erro.errors?.map((e) => e.message).join(" / ") || erro.message;
  console.error(`\nFalha ao semear: ${detalhe}`);
  console.error("O banco está de pé e migrado? Rode: npm run migrar\n");
  process.exitCode = 1;
} finally {
  await pool.end();
}
