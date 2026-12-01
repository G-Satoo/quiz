-- ============================================================
-- 031 - Título sugerido pela IA na triagem de uma denúncia
--
-- Um quiz pode estar certo e mesmo assim envelhecer: "Seleção
-- brasileira de hoje", feito em 2024, tinha as respostas certas
-- quando foi criado. Mudar o gabarito transformaria o quiz em outro;
-- o certo é DATAR o título ("Seleção brasileira em 2024"). A IA
-- propõe o título novo, e o administrador renomeia na fila ao
-- devolver o quiz ao catálogo (o autor não pode: no modo correção o
-- título fica travado).
-- ============================================================

ALTER TABLE denuncias
  ADD COLUMN titulo_sugerido TEXT CHECK (char_length(titulo_sugerido) <= 140);
