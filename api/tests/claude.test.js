// ============================================================
// O provedor Claude, sem rede
//
// A chamada de verdade precisa de chave e custa dinheiro; aqui fica
// o que dá para conferir sem ela: o esquema que vai para a API e o
// erro claro quando a chave falta.
// ============================================================

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { ErroIA, conferirPergunta, paraJsonSchema } from "../src/servicos/ia.js";

describe("paraJsonSchema", () => {
  it("converte o formato do Gemini em JSON Schema fechado", () => {
    const esquema = paraJsonSchema({
      type: "OBJECT",
      properties: {
        decisao: { type: "STRING", enum: ["aprovar", "recusar"] },
        perguntas: { type: "ARRAY", items: { type: "INTEGER" } },
        itens: {
          type: "ARRAY",
          items: { type: "OBJECT", properties: { ok: { type: "BOOLEAN" } }, required: ["ok"] }
        }
      },
      required: ["decisao"]
    });

    assert.deepEqual(esquema, {
      type: "object",
      properties: {
        decisao: { type: "string", enum: ["aprovar", "recusar"] },
        perguntas: { type: "array", items: { type: "integer" } },
        itens: {
          type: "array",
          items: {
            type: "object",
            properties: { ok: { type: "boolean" } },
            required: ["ok"],
            additionalProperties: false
          }
        }
      },
      required: ["decisao"],
      additionalProperties: false
    });
  });
});

describe("provedor claude", () => {
  it("sem chave, avisa que falta a chave (e não chama a rede)", async () => {
    const antes = { ...process.env };
    process.env.IA_PROVEDOR = "claude";
    delete process.env.IA_CHAVE;
    delete process.env.ANTHROPIC_API_KEY;

    try {
      await assert.rejects(
        conferirPergunta({ enunciado: "2 + 2?", alternativas: [{ texto: "4" }, { texto: "5" }] }),
        (erro) => erro instanceof ErroIA && erro.codigo === "sem-chave"
      );
    } finally {
      process.env = antes;
    }
  });
});
