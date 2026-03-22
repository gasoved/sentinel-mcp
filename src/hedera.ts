import { createHash } from "node:crypto";

import {
  Client,
  PrivateKey,
  Timestamp,
  TopicId,
  TopicMessageSubmitTransaction
} from "@hashgraph/sdk";

import type { HederaAuditRecord, ToolName } from "./types.js";

export interface HederaEventPayload {
  tenant_id: string;
  agent_id: string;
  tool: ToolName;
  amount: number;
  destination: string;
  idempotency_key: string;
  timestamp: string;
}

export interface HederaPublishResult {
  intent_hash: string;
  hedera_consensus_timestamp: string;
  hedera_sequence_number: string;
}

export interface HederaSubmitter {
  submitIntent(payload: HederaEventPayload): Promise<HederaPublishResult>;
}

export type PublishToolEvent = (payload: HederaEventPayload) => Promise<HederaPublishResult>;

export function hashToolEvent(payload: HederaEventPayload): string {
  return createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");
}

function formatConsensusTimestamp(timestamp: Timestamp | null): string {
  if (timestamp === null) {
    throw new Error("Hedera record did not include a consensus timestamp.");
  }

  return timestamp.toDate().toISOString();
}

export function createHederaPublisher(submitter: HederaSubmitter): PublishToolEvent {
  return async (payload) => submitter.submitIntent(payload);
}

export class HederaTopicSubmitter implements HederaSubmitter {
  constructor(
    private readonly client: Client,
    private readonly topicId: TopicId
  ) {}

  async submitIntent(payload: HederaEventPayload): Promise<HederaPublishResult> {
    const intent_hash = hashToolEvent(payload);
    const transaction = new TopicMessageSubmitTransaction()
      .setTopicId(this.topicId)
      .setMessage(intent_hash);
    const response = await transaction.execute(this.client);
    const [record, receipt] = await Promise.all([
      response.getRecord(this.client),
      response.getReceipt(this.client)
    ]);

    if (receipt.topicSequenceNumber === null) {
      throw new Error("Hedera receipt did not include a topic sequence number.");
    }

    return {
      intent_hash,
      hedera_consensus_timestamp: formatConsensusTimestamp(record.consensusTimestamp),
      hedera_sequence_number: receipt.topicSequenceNumber.toString()
    };
  }
}

export function createHederaClientFromEnv(config: {
  hederaNetwork: "testnet" | "mainnet";
  hederaOperatorId: string;
  hederaOperatorKey: string;
  hederaTopicId: string;
}): { client: Client; topicId: TopicId } {
  const client =
    config.hederaNetwork === "mainnet" ? Client.forMainnet() : Client.forTestnet();

  client.setOperator(
    config.hederaOperatorId,
    PrivateKey.fromString(config.hederaOperatorKey)
  );

  return {
    client,
    topicId: TopicId.fromString(config.hederaTopicId)
  };
}

export interface HederaMirrorTopicMessage {
  sequence_number?: string;
  consensus_timestamp?: string;
  message?: string;
}

export async function verifyHederaMessage(
  mirrorNodeUrl: string,
  topicId: string,
  sequenceNumber: string
): Promise<HederaMirrorTopicMessage> {
  const response = await fetch(
    `${mirrorNodeUrl}/api/v1/topics/${topicId}/messages/${sequenceNumber}`
  );

  if (!response.ok) {
    throw new Error(
      `Failed to verify Hedera message ${topicId}/${sequenceNumber}: ${response.status}`
    );
  }

  return (await response.json()) as HederaMirrorTopicMessage;
}

export function toAuditRecord(
  payload: HederaEventPayload,
  result: HederaPublishResult
): HederaAuditRecord {
  return {
    tool: payload.tool,
    tenant_id: payload.tenant_id,
    agent_id: payload.agent_id,
    idempotency_key: payload.idempotency_key,
    intent_hash: result.intent_hash,
    hedera_consensus_timestamp: result.hedera_consensus_timestamp,
    hedera_sequence_number: result.hedera_sequence_number
  };
}
