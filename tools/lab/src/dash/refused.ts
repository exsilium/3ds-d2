/** What a request is refused with: the HTTP status, and the reason in words. */
export class Refused extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
