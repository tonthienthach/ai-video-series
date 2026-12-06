import { Injectable } from "@nestjs/common";
import { Observable, Subject } from "rxjs";

export interface JobProgressEvent {
  type: "connected" | "progress" | "done" | "error";
  jobId: string;
  stage?: string;
  progress?: number;
  logs?: string[];
  job?: any;
  error?: string;
}

@Injectable()
export class JobQueueService {
  private readonly subjects = new Map<string, Subject<JobProgressEvent>>();
  private tail: Promise<void> = Promise.resolve();

  enqueue(task: () => Promise<void>): void {
    this.tail = this.tail.then(task).catch(() => {});
  }

  getStream(jobId: string): Observable<MessageEvent> {
    if (!this.subjects.has(jobId)) {
      this.subjects.set(jobId, new Subject<JobProgressEvent>());
    }
    const subject = this.subjects.get(jobId)!;
    return new Observable<MessageEvent>((subscriber) => {
      subscriber.next({
        data: { type: "connected", jobId },
      } as MessageEvent);

      const sub = subject.subscribe({
        next: (payload) => {
          subscriber.next({ data: payload } as MessageEvent);
        },
      });
      return () => sub.unsubscribe();
    });
  }

  emit(jobId: string, event: JobProgressEvent): void {
    this.subjects.get(jobId)?.next(event);
  }
}
