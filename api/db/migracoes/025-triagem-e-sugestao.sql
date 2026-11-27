-- ============================================================
-- 025 - Triagem das denúncias e sugestão da IA ao administrador
--
-- Até aqui toda denúncia ia direto para a fila — inclusive "achei
-- difícil" ou "é pegadinha", que não violam regra nenhuma. E três
-- dessas tiravam o quiz do ar. Agora a IA lê a denúncia junto com o
-- quiz antes:
--
--   arquivada  não aponta violação: fica registrada, já resolvida,
--              e não entra na fila nem conta para tirar do ar;
--   procede    entra na fila;
--   duvida     entra na fila (um humano decide);
--   (nulo)     a IA estava fora do ar: entra na fila, como antes.
--
-- Em todo caso a IA deixa para o administrador o que viu
-- (triagem_motivo), o que sugere fazer (sugestao) e quais perguntas
-- apontou (perguntas_suspeitas, ids de perguntas).
--
-- O quiz guarda o mesmo par para quando foi a análise de publicação
-- que mandou para a fila ("revisar").
-- ============================================================

ALTER TABLE denuncias
  ADD COLUMN triagem TEXT CHECK (triagem IN ('procede', 'duvida', 'arquivada')),
  ADD COLUMN triagem_motivo TEXT CHECK (char_length(triagem_motivo) <= 300),
  ADD COLUMN sugestao TEXT CHECK (char_length(sugestao) <= 300),
  ADD COLUMN perguntas_suspeitas INTEGER[] NOT NULL DEFAULT '{}';

ALTER TABLE quizzes
  ADD COLUMN sugestao_ia TEXT CHECK (char_length(sugestao_ia) <= 300),
  ADD COLUMN perguntas_suspeitas INTEGER[] NOT NULL DEFAULT '{}';
