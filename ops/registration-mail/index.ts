import { handle } from './worker.ts';
Deno.serve(req=>handle(req,Deno.env));
