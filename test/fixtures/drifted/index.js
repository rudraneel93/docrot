export function add(a, b) { return a + b; }
export class Client {
  static create(opts) { return new Client(opts); }
  get(path) { return `GET ${path}`; }
}
export const config = { retries: 3, timeout: 1000 };
export default { add, Client };
