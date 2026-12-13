import { readJson, withHandler } from "@/server/http/handler";
import { getScheduleService } from "@/server/temporal/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = withHandler(async (_request, { params }: Context) =>
  Response.json({ data: await getScheduleService().get((await params).id) }));

export const POST = withHandler(async (request, { params }: Context) =>
  Response.json({ data: await getScheduleService().schedule((await params).id, await readJson(request)) }, { status: 201 }));

export const PATCH = withHandler(async (request, { params }: Context) =>
  Response.json({ data: await getScheduleService().reschedule((await params).id, await readJson(request)) }));

export const DELETE = withHandler(async (_request, { params }: Context) =>
  Response.json({ data: await getScheduleService().cancel((await params).id) }));
