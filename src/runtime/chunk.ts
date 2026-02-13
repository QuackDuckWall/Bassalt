import type { RuntimeVal } from "./values.ts";

export interface Chunk {
  code: number[];           // flat bytecode
  constants: RuntimeVal[];  // constant pool
  lines: number[];          // source line per instruction
}

export interface CompiledFn {
  type: "compiled-fn";
  name: string;
  arity: number;
  localCount: number;
  chunk: Chunk;
}

export function newChunk(): Chunk {
  return { code: [], constants: [], lines: [] };
}

export function addConstant(chunk: Chunk, value: RuntimeVal): number {
  chunk.constants.push(value);
  return chunk.constants.length - 1;
}

export function emit(chunk: Chunk, byte: number, line: number): void {
  chunk.code.push(byte);
  chunk.lines.push(line);
}

export function emitPair(chunk: Chunk, op: number, operand: number, line: number): void {
  emit(chunk, op, line);
  emit(chunk, operand, line);
}

// Emit a 16-bit jump placeholder, returns the offset to patch later
export function emitJump(chunk: Chunk, op: number, line: number): number {
  emit(chunk, op, line);
  emit(chunk, 0xff, line); // hi placeholder
  emit(chunk, 0xff, line); // lo placeholder
  return chunk.code.length - 2;
}

// Patch a previously emitted jump with the actual offset
export function patchJump(chunk: Chunk, offset: number): void {
  const jump = chunk.code.length - offset - 2;
  chunk.code[offset] = (jump >> 8) & 0xff;
  chunk.code[offset + 1] = jump & 0xff;
}

// Note: emitLoop is now done inline in bc_compiler to avoid hardcoded opcode values
