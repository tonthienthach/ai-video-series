import { Injectable } from "@nestjs/common";
import { Observable, Subject } from "rxjs";

export interface JobProgressEvent {
  type: "connected" | "snapshot" | "progress" | "done" | "error" | "ping";
  jobId: string;
  stage?: string;
  progress?: number;
  logs?: string[];
  job?: any;
  error?: string | null;
}

@Injectable()
export class JobQueueService {
  private readonly subjects = new Map<string, Subject<JobProgressEvent>>();
  private tail: Promise<void> = Promise.resolve();

  enqueue(task: () => Promise<void>): void {
    this.tail = this.tail.then(task).catch(() => {});
  }

  getStream(jobId: string): Observable<MessageEvent> {
    let subject = this.subjects.get(jobId);
    if (!subject) {
      subject = new Subject<JobProgressEvent>();
      this.subjects.set(jobId, subject);
    }
    const current = subject;
    return new Observable<MessageEvent>((subscriber) => {
      subscriber.next({
        data: { type: "connected", jobId },
      } as MessageEvent);

      const sub = current.subscribe({
        next: (payload) => subscriber.next({ data: payload } as MessageEvent),
        complete: () => subscriber.complete(),
      });
      return () => {
        sub.unsubscribe();
        // Không còn ai nghe thì dọn subject để tránh rò bộ nhớ.
        if (current.observers.length === 0 && this.subjects.get(jobId) === current) {
          this.subjects.delete(jobId);
        }
      };
    });
  }

  emit(jobId: string, event: JobProgressEvent): void {
    const subject = this.subjects.get(jobId);
    if (!subject) return;
    subject.next(event);
    if (event.type === "done" || event.type === "error") {
      subject.complete();
      this.subjects.delete(jobId);
    }
  }
}
