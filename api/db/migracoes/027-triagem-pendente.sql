-- ============================================================
-- 027 - Triagem em segundo plano
--
-- A IA às vezes leva mais de 30 segundos para ler uma denúncia, e
-- quem denunciou não pode ficar esperando isso. Agora a denúncia é
-- gravada na hora como "pendente"; a IA lê em seguida, com mais
-- tempo, sem segurar a resposta. Dois estados novos:
--
--   pendente  a IA ainda não terminou de ler;
--   sem-ia    a IA não conseguiu ler (fora do ar, cota): a denúncia
--             vale como antes da triagem existir.
--
-- Só denúncia já lida (procede, duvida ou sem-ia) conta para as três
-- que tiram um quiz do ar: uma que vai ser arquivada não pode
-- derrubar quiz nenhum enquanto espera.
-- ============================================================

ALTER TABLE denuncias DROP CONSTRAINT denuncias_triagem_check;
ALTER TABLE denuncias ADD CONSTRAINT denuncias_triagem_check
  CHECK (triagem IN ('pendente', 'procede', 'duvida', 'arquivada', 'sem-ia'));

-- As que ficaram sem triagem antes disto valem como "sem-ia".
UPDATE denuncias SET triagem = 'sem-ia' WHERE triagem IS NULL;
