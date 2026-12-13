import { fileURLToPath } from "node:url";
import { NativeConnection, Worker } from "@temporalio/worker";
import { logger } from "../logger";
import { createStatusUpdateActivities } from "./activities";
import { getTemporalConfig } from "./config";

/** Окремий процес (`npm run worker`): виконує workflow і activity. Next.js його не імпортує. */
const main = async () => {
  const { address, namespace, taskQueue } = getTemporalConfig();
  const connection = await NativeConnection.connect({ address });
  try {
    const worker = await Worker.create({
      connection, namespace, taskQueue,
      workflowsPath: fileURLToPath(new URL("./workflows.ts", import.meta.url)),
      activities: createStatusUpdateActivities(),
    });
    logger.info({ address, namespace, taskQueue }, "Temporal worker started");
    await worker.run();
  } finally {
    await connection.close();
  }
};

main().catch((error: unknown) => {
  logger.error({ errorName: error instanceof Error ? error.name : "unknown", message: error instanceof Error ? error.message : undefined }, "Temporal worker failed");
  process.exitCode = 1;
});
