-- ============================================================
-- 029 - O autor pode dispensar o recado da moderação
--
-- O recado aparece no perfil (o envelope na capa) e na página do
-- quiz. Depois de lido, o autor pode tirá-lo dali. Uma decisão nova
-- da moderação (um recado novo) faz ele aparecer de novo: o gatilho
-- abaixo zera o "dispensado" sempre que o motivo muda.
-- ============================================================

ALTER TABLE quizzes ADD COLUMN recado_dispensado BOOLEAN NOT NULL DEFAULT FALSE;

CREATE FUNCTION recado_novo_aparece() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.moderacao_motivo IS DISTINCT FROM OLD.moderacao_motivo THEN
    NEW.recado_dispensado := FALSE;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER recado_volta_quando_muda
  BEFORE UPDATE OF moderacao_motivo ON quizzes
  FOR EACH ROW EXECUTE FUNCTION recado_novo_aparece();
