# ADR 1: One image, separate web and worker processes

Status: accepted, 2026-12-30

## Context

Reading, splitting and embedding a document can take minutes and can fail. That does not fit inside a web request. The guide also asks for a modular monolith, not microservices.

## Options

1. **Do the work inside the web process.** Simplest, but a restart loses the work and a heavy document slows every visitor.
2. **Separate worker service with its own image.** Isolated, but the two can be deployed at different versions and disagree about job formats.
3. **One image with two commands.** Separate processes that always share the same code.

## Choice

Option 3. Next.js builds a standalone server. esbuild bundles the worker and the database scripts. BullMQ on Redis connects web and worker.

## Consequences

- Web and worker can be scaled and restarted separately.
- The host must run a process continuously, so a purely serverless host is not enough.
- The image contains code that each process does not use.
- BullMQ cannot load its Redis client by itself inside a bundle, so our code creates the connection and passes it in.
