// Prueba de terminal: ejercita el flujo real (parsear -> resumir -> preguntar)
// sin abrir la UI de Electron. Uso:  node dist/cli-test.js <archivo> ["pregunta"]
import { config } from "dotenv";
import path from "node:path";
config({ path: path.join(__dirname, "..", ".env") });

import { parseFile } from "./transcripts";
import { summarize, ask } from "./engine";

async function main() {
  const file = process.argv[2];
  const question = process.argv[3] || "¿Cuáles son las tareas pendientes y quién es responsable de cada una?";
  if (!file) {
    console.error("Uso: node dist/cli-test.js <archivo.vtt|.docx|.txt> [pregunta]");
    process.exit(1);
  }

  console.log(`\n📄 Parseando: ${file}`);
  const parsed = await parseFile(path.resolve(file));
  console.log(`   formato=${parsed.format}, ${parsed.text.length} caracteres\n`);

  console.log("✨ Generando apuntes con Ollama (local)...\n");
  const summary = await summarize(parsed.text);
  console.log("================ APUNTES ================\n");
  console.log(summary);

  console.log(`\n\n❓ Pregunta de prueba: ${question}\n`);
  const answer = await ask(parsed.text, summary, [], question);
  console.log("================ RESPUESTA ================\n");
  console.log(answer);
  console.log("\n✅ Flujo completo OK.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e instanceof Error ? e.message : e);
  process.exit(1);
});
