import { createHash } from "node:crypto";

import {
  Client,
  PrivateKey,
  TopicId,
  TopicMessageSubmitTransaction
} from "@hashgraph/sdk";

export interface HederaEventPayload {
  toolName: "guarded_transfer" | "guarded_refund";
  amount: number;
  requestId: string;
}

export interface HederaSubmitter {
  submitMessage(message: string): Promise<string>;
}

export type PublishToolEvent = (payload: HederaEventPayload) => Promise<string>;

export function hashToolEvent(payload: HederaEventPayload): string {
  return createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");
}

export function createHederaPublisher(submitter: HederaSubmitter): PublishToolEvent {
  return async (payload) => {
    const messageHash = hashToolEvent(payload);

    return submitter.submitMessage(messageHash);
  };
}

export class HederaTopicSubmitter implements HederaSubmitter {
  constructor(
    private readonly client: Client,
    private readonly topicId: TopicId
  ) {}

  async submitMessage(message: string): Promise<string> {
    const transaction = new TopicMessageSubmitTransaction()
      .setTopicId(this.topicId)
      .setMessage(message);
    const response = await transaction.execute(this.client);
    const receipt = await response.getReceipt(this.client);

    if (receipt.topicSequenceNumber === null) {
      throw new Error("Hedera receipt did not include a topic sequence number.");
    }

    return receipt.topicSequenceNumber.toString();
  }
}

export function createHederaClientFromEnv(env: NodeJS.ProcessEnv = process.env): {
  client: Client;
  topicId: TopicId;
} {
  const network = env.HEDERA_NETWORK ?? "testnet";
  const operatorId = env.HEDERA_OPERATOR_ID;
  const operatorKey = env.HEDERA_OPERATOR_KEY;
  const topicId = env.HEDERA_TOPIC_ID;

  if (operatorId === undefined || operatorKey === undefined || topicId === undefined) {
    throw new Error(
      "Missing Hedera configuration. Set HEDERA_OPERATOR_ID, HEDERA_OPERATOR_KEY, and HEDERA_TOPIC_ID."
    );
  }

  const client =
    network === "mainnet" ? Client.forMainnet() : Client.forTestnet();

  client.setOperator(operatorId, PrivateKey.fromString(operatorKey));

  return {
    client,
    topicId: TopicId.fromString(topicId)
  };
}
