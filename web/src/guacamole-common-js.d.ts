// The parts of guacamole-common-js 1.6.0 the assistance viewer uses: its ESM build has a default export only,
// which @types/guacamole-common-js does not describe.
declare module 'guacamole-common-js' {
  namespace Guacamole {
    class Status {
      code: number;
      message?: string;
    }
    class Tunnel {
      onerror: ((status: Status) => void) | null;
      onstatechange: ((state: number) => void) | null;
    }
    class WebSocketTunnel extends Tunnel {
      constructor(url: string);
    }
    class Display {
      getElement(): HTMLElement;
      getWidth(): number;
      getHeight(): number;
      scale(scale: number): void;
      onresize: (() => void) | null;
    }
    class Client {
      constructor(tunnel: Tunnel);
      connect(data: string): void;
      disconnect(): void;
      getDisplay(): Display;
      sendKeyEvent(pressed: 0 | 1, keysym: number): void;
      sendMouseState(state: Mouse.State, applyDisplayScale: boolean): void;
      onerror: ((status: Status) => void) | null;
      onstatechange: ((state: number) => void) | null;
    }
    class Mouse {
      constructor(element: Element);
      onEach(
        types: string[],
        listener: (event: { state: Mouse.State }) => void,
      ): void;
    }
    namespace Mouse {
      class State {}
    }
    class Keyboard {
      constructor(element: Element | Document);
      onkeydown: ((keysym: number) => boolean | void) | null;
      onkeyup: ((keysym: number) => void) | null;
      reset(): void;
    }
  }
  export default Guacamole;
}
