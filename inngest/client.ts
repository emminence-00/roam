import { Inngest } from "inngest";

export const inngest = new Inngest({
  id: "roam",
  eventKey: process.env.INNGEST_EVENT_KEY,
});
