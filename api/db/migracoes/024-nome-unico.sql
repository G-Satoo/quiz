-- ============================================================
-- 024 - Nome de conta único
--
-- O nome da conta é o que aparece no ranking, no perfil, como autor
-- e, desde que logado não escolhe apelido, também dentro da sala.
-- Duas contas "Caio" deixariam todos esses lugares ambíguos — e uma
-- conta nova poderia se passar por alguém conhecido do ranking.
--
-- Único sem diferenciar maiúsculas nem espaços nas pontas: "Caio",
-- "caio" e " Caio " são o mesmo nome.
-- ============================================================

-- Se já houver repetidos, os mais novos ganham um número ("Caio 2"),
-- para o índice poder ser criado. O mais antigo fica com o nome.
WITH repetidos AS (
  SELECT id, nome,
         row_number() OVER (PARTITION BY lower(trim(nome)) ORDER BY id) AS n
    FROM usuarios
)
UPDATE usuarios u
   SET nome = left(trim(r.nome), 76) || ' ' || r.n
  FROM repetidos r
 WHERE u.id = r.id AND r.n > 1;

CREATE UNIQUE INDEX usuarios_nome_unico ON usuarios (lower(trim(nome)));
