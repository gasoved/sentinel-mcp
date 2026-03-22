export interface Logger {
  info(message: string, payload?: unknown): void;
}

export const consoleLogger: Logger = {
  info(message, payload) {
    if (payload === undefined) {
      console.log(message);
      return;
    }

    console.log(message, payload);
  }
};
