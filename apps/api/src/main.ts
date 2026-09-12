import "reflect-metadata";
import "dotenv/config";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, NestFastifyApplication } from "@nestjs/platform-fastify";
import { AppModule } from "./app.module";
import { auth } from "./auth/auth.config";

/**
 * Only the handful of fields toWebRequest actually reads — avoids importing
 * FastifyRequest's full generic type, which duplicate-installs across
 * @nestjs/platform-fastify's internal fastify version and our own and then
 * fails to structurally match.
 */
interface MinimalRequest {
  protocol: string;
  hostname: string;
  url: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

/**
 * Fastify always drains the request stream itself before a route handler
 * runs — there is no unconsumed stream left for Better Auth's Node adapter
 * (toNodeHandler) to read from `request.raw`. Building a standard Web
 * Request from the already-buffered body sidesteps that entirely, and is
 * the same shape Better Auth expects from any fetch-based runtime (Hono,
 * SvelteKit, Cloudflare Workers, ...).
 */
function toWebRequest(request: MinimalRequest): Request {
  const url = `${request.protocol}://${request.hostname}${request.url}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    headers.append(key, Array.isArray(value) ? value.join(", ") : value);
  }
  const hasBody = !["GET", "HEAD"].includes(request.method);
  return new Request(url, {
    method: request.method,
    headers,
    body: hasBody ? new Uint8Array(request.body as Buffer) : undefined,
  });
}

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ logger: true }),
  );

  // Better Auth owns /api/v1/auth/* directly on the raw Fastify instance —
  // not a Nest controller — since its route surface (sign-up/email,
  // sign-in/email, get-session, ...) is generated from its own config
  // rather than declared as our own DTOs. The passthrough buffer parser is
  // scoped to this plugin's encapsulation context only, so it never affects
  // Nest controllers' normal JSON body parsing.
  const fastify = app.getHttpAdapter().getInstance();
  await fastify.register(async (instance) => {
    // Fastify's built-in application/json parser takes priority over a "*"
    // wildcard, so it has to be overridden by name here, not just added to.
    // Scoped to this plugin's encapsulation context only.
    const passthrough = (_req: unknown, payload: Buffer, done: (err: null, body: Buffer) => void) =>
      done(null, payload);
    instance.addContentTypeParser("application/json", { parseAs: "buffer" }, passthrough);
    instance.addContentTypeParser("*", { parseAs: "buffer" }, passthrough);
    instance.all("/api/v1/auth/*", async (request, reply) => {
      const response = await auth.handler(toWebRequest(request));
      reply.status(response.status);
      response.headers.forEach((value, key) => reply.header(key, value));
      reply.send(Buffer.from(await response.arrayBuffer()));
    });
  });

  app.setGlobalPrefix("api/v1");

  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port, "0.0.0.0");
}

bootstrap();
