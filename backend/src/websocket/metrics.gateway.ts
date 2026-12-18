import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { redisSub } from '../config/redis.js';

export function setupMetricsWebSocket(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
  });

  // Handle HTTP upgrade only for /ws/metrics
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '', `http://${request.headers.host}`);
    if (url.pathname === '/ws/metrics') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  const clients = new Set<WebSocket>();

  wss.on('connection', (ws) => {
    clients.add(ws);

    ws.on('close', () => {
      clients.delete(ws);
    });

    ws.on('error', () => {
      clients.delete(ws);
    });
  });

  // Subscribe to Redis Pub/Sub live telemetry channel
  try {
    redisSub.subscribe('channel:live-metrics', (err) => {
      if (err) {
        console.warn('⚠️ Failed to subscribe to channel:live-metrics:', err.message);
      } else {
        console.log('📡 Subscribed to Redis channel:live-metrics for WebSocket streaming.');
      }
    });

    redisSub.on('message', (channel, message) => {
      if (channel === 'channel:live-metrics') {
        for (const client of clients) {
          if (client.readyState === WebSocket.OPEN) {
            try {
              client.send(message);
            } catch {
              clients.delete(client);
            }
          }
        }
      }
    });
  } catch (err) {
    console.warn('⚠️ Redis subscription error in metrics gateway:', err);
  }

  return wss;
}

