type Token =
  | { type: "number"; value: number }
  | { type: "operator"; value: string }
  | { type: "paren"; value: "(" | ")" };

function tokenize(input: string): Token[] | null {
  const tokens: Token[] = [];
  let index = 0;
  while (index < input.length) {
    const character = input[index];
    if (/\s/.test(character)) {
      index += 1;
      continue;
    }
    if (character === "(" || character === ")") {
      tokens.push({ type: "paren", value: character });
      index += 1;
      continue;
    }
    if ("+-*/%^".includes(character)) {
      tokens.push({ type: "operator", value: character });
      index += 1;
      continue;
    }
    if (character === "×") {
      tokens.push({ type: "operator", value: "*" });
      index += 1;
      continue;
    }
    if (character === "÷") {
      tokens.push({ type: "operator", value: "/" });
      index += 1;
      continue;
    }
    if (character === "−") {
      tokens.push({ type: "operator", value: "-" });
      index += 1;
      continue;
    }
    if (/\d|\./.test(character)) {
      let number = "";
      while (index < input.length && /[\d.]/.test(input[index])) {
        number += input[index];
        index += 1;
      }
      if (input[index] === "e" || input[index] === "E") {
        number += input[index];
        index += 1;
        if (input[index] === "+" || input[index] === "-") {
          number += input[index];
          index += 1;
        }
        let exponentDigits = 0;
        while (index < input.length && /\d/.test(input[index])) {
          number += input[index];
          index += 1;
          exponentDigits += 1;
        }
        if (exponentDigits === 0) return null;
      }
      if (
        !/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(number)
      ) {
        return null;
      }
      tokens.push({ type: "number", value: Number(number) });
      continue;
    }
    return null;
  }
  return tokens;
}

function evaluateTokens(tokens: Token[]): number | null {
  let position = 0;
  const peek = () => tokens[position];
  const take = () => tokens[position++];

  const parseExpression = (): number | null => {
    let value = parseTerm();
    if (value === null) return null;
    while (
      peek()?.type === "operator" &&
      (peek() as { value: string }).value.match(/^[+-]$/)
    ) {
      const operator = (take() as { value: string }).value;
      const right = parseTerm();
      if (right === null) return null;
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };

  const parseTerm = (): number | null => {
    let value = parseUnary();
    if (value === null) return null;
    while (
      peek()?.type === "operator" &&
      (peek() as { value: string }).value.match(/^[*/%]$/)
    ) {
      const operator = (take() as { value: string }).value;
      const right = parseUnary();
      if (right === null) return null;
      if (operator === "*") value *= right;
      else if (operator === "/") value /= right;
      else value %= right;
    }
    return value;
  };

  const parseUnary = (): number | null => {
    const token = peek();
    if (
      token?.type === "operator" &&
      ((token as { value: string }).value === "+" ||
        (token as { value: string }).value === "-")
    ) {
      const operator = (take() as { value: string }).value;
      const value = parseUnary();
      if (value === null) return null;
      return operator === "-" ? -value : value;
    }
    return parsePower();
  };

  const parsePower = (): number | null => {
    const base = parsePrimary();
    if (base === null) return null;
    if (
      peek()?.type === "operator" &&
      (peek() as { value: string }).value === "^"
    ) {
      take();
      const exponent = parseUnary();
      if (exponent === null) return null;
      return base ** exponent;
    }
    return base;
  };

  const parsePrimary = (): number | null => {
    const token = take();
    if (!token) return null;
    if (token.type === "number") return token.value;
    if (token.type === "paren" && token.value === "(") {
      const value = parseExpression();
      const closing = take();
      if (
        value === null ||
        !closing ||
        closing.type !== "paren" ||
        closing.value !== ")"
      ) {
        return null;
      }
      return value;
    }
    return null;
  };

  const result = parseExpression();
  if (result === null || position !== tokens.length) return null;
  return result;
}

export function evaluateExpression(input: string): number | null {
  const trimmed = input.trim();
  const hasOperator = /[+\-*/%^×÷−()]/.test(trimmed);
  const hasExponent = /\d(?:\.\d+)?[eE][+-]?\d+/.test(trimmed);
  if (
    !trimmed ||
    (!hasOperator && !hasExponent) ||
    !/^[\d\s.+\-*/%^()×÷−eE]+$/.test(trimmed)
  ) {
    return null;
  }
  const tokens = tokenize(trimmed);
  if (!tokens || tokens.length === 0) return null;
  const result = evaluateTokens(tokens);
  return result !== null && Number.isFinite(result) ? result : null;
}

export function formatCalculation(value: number) {
  const rounded = Math.round(value * 1e10) / 1e10;
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 10,
  }).format(rounded);
}
