import type { Health } from "@/shared/api/health/schema";
import { getServerEnv } from "@/shared/config/env";

export const dynamic = "force-dynamic";

export const GET = () => {
  const { aiMode, agentQuota, TEMPORAL_ADDRESS } = getServerEnv();
  return Response.json({ status: "ok", aiMode, agentQuota, temporal: Boolean(TEMPORAL_ADDRESS) } satisfies Health);
};
