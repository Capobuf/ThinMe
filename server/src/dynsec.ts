import { randomUUID } from 'node:crypto';
import type { MqttClient } from 'mqtt';

export const DYNSEC_RESPONSE_TOPIC = '$CONTROL/dynamic-security/v1/response';

interface DynsecResponse {
  command: string;
  correlationData?: string;
  error?: string;
  data?: unknown;
}

/** Runs one Mosquitto Dynamic Security command. The client must be subscribed to DYNSEC_RESPONSE_TOPIC. */
export function dynsec<T = unknown>(
  client: MqttClient,
  command: { command: string } & Record<string, unknown>,
): Promise<T> {
  const correlationData = randomUUID();
  return new Promise<T>((resolve, reject) => {
    const onMessage = (topic: string, payload: Buffer) => {
      if (topic !== DYNSEC_RESPONSE_TOPIC) return;
      const { responses } = JSON.parse(payload.toString()) as {
        responses: DynsecResponse[];
      };
      const response = responses.find(
        (r) => r.correlationData === correlationData,
      );
      if (!response) return;
      done();
      if (response.error) {
        reject(new Error(`Mosquitto ${response.command}: ${response.error}`));
      } else {
        resolve(response.data as T);
      }
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error(`Mosquitto ${command.command}: no response`));
    }, 5_000);
    const done = () => {
      clearTimeout(timer);
      client.off('message', onMessage);
    };
    client.on('message', onMessage);
    client.publish(
      '$CONTROL/dynamic-security/v1',
      JSON.stringify({ commands: [{ ...command, correlationData }] }),
      { qos: 1 },
      (error) => {
        if (error) {
          done();
          reject(error);
        }
      },
    );
  });
}
