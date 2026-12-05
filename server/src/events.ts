import { Injectable, type MessageEvent } from '@nestjs/common';
import { Subject } from 'rxjs';

/** The console's live stream (SPEC 12.7): ids and minimal data only, REST stays authoritative. */
@Injectable()
export class ConsoleEvents extends Subject<MessageEvent> {}
