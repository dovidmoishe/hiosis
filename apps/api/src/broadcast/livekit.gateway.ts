import { randomUUID } from 'node:crypto';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
} from 'livekit-server-sdk';
export function broadcastConfig() {
  const url = process.env.LIVEKIT_URL,
    key = process.env.LIVEKIT_API_KEY,
    secret = process.env.LIVEKIT_API_SECRET;
  if (!url || !key || !secret)
    throw new ServiceUnavailableException(
      'Configure LiveKit URL, API key and API secret',
    );
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ServiceUnavailableException('Invalid broadcast configuration');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== '/' ||
    ![
      'wss:',
      'https:',
      ...(process.env.NODE_ENV !== 'production' && local
        ? ['ws:', 'http:']
        : []),
    ].includes(parsed.protocol) ||
    secret.length < 32
  )
    throw new ServiceUnavailableException('Invalid broadcast configuration');
  const ws = new URL(parsed);
  ws.protocol = ['https:', 'wss:'].includes(parsed.protocol) ? 'wss:' : 'ws:';
  const http = new URL(parsed);
  http.protocol = ['https:', 'wss:'].includes(parsed.protocol)
    ? 'https:'
    : 'http:';
  return {
    url: ws.toString().replace(/\/$/, ''),
    http: http.toString().replace(/\/$/, ''),
    key,
    secret,
  };
}
@Injectable()
export class LivekitGateway {
  configured() {
    try {
      broadcastConfig();
      return true;
    } catch {
      return false;
    }
  }
  private client() {
    const c = broadcastConfig();
    return new RoomServiceClient(c.http, c.key, c.secret, {
      requestTimeout: 5,
    });
  }
  async prepare(room: string) {
    try {
      await this.client().createRoom({
        name: room,
        maxParticipants: 101,
        emptyTimeout: 90,
        departureTimeout: 30,
      });
    } catch {
      throw new ServiceUnavailableException(
        'Broadcast provider could not prepare the room',
      );
    }
  }
  async token(room: string, publisher: boolean) {
    const c = broadcastConfig();
    const token = new AccessToken(c.key, c.secret, {
      identity: publisher ? 'publisher' : `viewer-${randomUUID()}`,
      ttl: 30,
      name: publisher ? 'Match broadcaster' : 'Viewer',
    });
    token.addGrant({
      roomJoin: true,
      room,
      canPublish: publisher,
      canSubscribe: !publisher,
      canPublishData: false,
      canPublishSources: publisher
        ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
        : [],
      hidden: !publisher,
    });
    return { url: c.url, token: await token.toJwt() };
  }
  async publisherReady(room: string) {
    try {
      const participants = await this.client().listParticipants(room);
      return participants.some(
        (p) =>
          p.identity === 'publisher' &&
          p.tracks.some(
            (t) => t.source === TrackSource.SCREEN_SHARE && !t.muted,
          ),
      );
    } catch {
      throw new ServiceUnavailableException(
        'Unable to verify the publisher feed',
      );
    }
  }
  async stop(room: string) {
    const client = this.client();
    try {
      await client.removeParticipant(room, 'publisher', {
        revokeTokenTs: BigInt(Math.floor(Date.now() / 1000) + 120),
      });
    } catch (e: unknown) {
      if (!(
        e &&
        typeof e === 'object' &&
        'code' in e &&
        e.code === 'not_found'
      ))
        throw new ServiceUnavailableException(
          'Publisher revocation needs retry',
        );
    }
    try {
      await client.deleteRoom(room);
    } catch (e: unknown) {
      if (!(
        e &&
        typeof e === 'object' &&
        'code' in e &&
        e.code === 'not_found'
      ))
        throw new ServiceUnavailableException('Broadcast shutdown needs retry');
    }
  }
  async receive(body: string, authorization?: string) {
    const c = broadcastConfig();
    try {
      return await new WebhookReceiver(c.key, c.secret).receive(
        body,
        authorization,
      );
    } catch {
      throw new Error('Invalid LiveKit webhook');
    }
  }
}
