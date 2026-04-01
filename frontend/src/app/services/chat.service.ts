import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { BehaviorSubject } from 'rxjs';
import { environment } from '../../environments/environment';

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt?: Date;
  isLoading?: boolean;
}

export interface Conversation {
  id: string;
  threadId?: string;
  userId: string;
  title: string;
  messages: Message[];
  createdAt: Date;
}

@Injectable({
  providedIn: 'root',
})
export class ChatService {
  private readonly apiUrl = environment.apiUrl;
  private readonly userId = this.getOrCreateUserId();

  private conversationsSubject = new BehaviorSubject<Conversation[]>([]);
  conversations$ = this.conversationsSubject.asObservable();

  private activeConversationSubject = new BehaviorSubject<Conversation | null>(null);
  activeConversation$ = this.activeConversationSubject.asObservable();

  private isLoadingSubject = new BehaviorSubject<boolean>(false);
  isLoading$ = this.isLoadingSubject.asObservable();

  constructor(private http: HttpClient) {
    this.loadFromStorage();
  }

  private getOrCreateUserId(): string {
    let uid = localStorage.getItem('northland_user_id');
    if (!uid) {
      uid = crypto.randomUUID();
      localStorage.setItem('northland_user_id', uid);
    }
    return uid;
  }

  private loadFromStorage(): void {
    try {
      const stored = localStorage.getItem('northland_conversations');
      if (stored) {
        const convs = JSON.parse(stored) as Conversation[];
        this.conversationsSubject.next(convs);
        if (convs.length > 0) {
          this.activeConversationSubject.next(convs[0]);
        }
      }
    } catch {
      // ignore
    }
  }

  private saveToStorage(conversations: Conversation[]): void {
    try {
      localStorage.setItem('northland_conversations', JSON.stringify(conversations));
    } catch {
      // ignore
    }
  }

  startNewConversation(): Conversation {
    const conversation: Conversation = {
      id: crypto.randomUUID(),
      userId: this.userId,
      title: 'New Conversation',
      messages: [],
      createdAt: new Date(),
    };
    const updated = [conversation, ...this.conversationsSubject.value];
    this.conversationsSubject.next(updated);
    this.activeConversationSubject.next(conversation);
    this.saveToStorage(updated);
    return conversation;
  }

  setActiveConversation(conversation: Conversation): void {
    this.activeConversationSubject.next(conversation);
  }

  async sendMessage(userText: string): Promise<void> {
    let conversation = this.activeConversationSubject.value;
    if (!conversation) {
      conversation = this.startNewConversation();
    }

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: userText,
      createdAt: new Date(),
    };

    const loadingMsg: Message = {
      id: 'loading-' + Date.now(),
      role: 'assistant',
      content: '',
      isLoading: true,
    };

    conversation = {
      ...conversation,
      title: conversation.messages.length === 0 ? userText.slice(0, 45) : conversation.title,
      messages: [...conversation.messages, userMessage, loadingMsg],
    };
    this.updateConversation(conversation);
    this.isLoadingSubject.next(true);

    try {
      // Step 1: start the run
      const started = await this.http
        .post<{ thread_id: string; run_id: string; status: string }>(
          `${this.apiUrl}/chat/start`,
          { user_input: userText, user_id: this.userId }
        )
        .toPromise();

      // Store thread_id on the conversation for context
      conversation = { ...conversation, threadId: started!.thread_id };
      this.updateConversation(conversation);

      // Step 2: poll until the run completes
      const assistantText = await this.pollRunStatus(started!.thread_id, started!.run_id);

      const assistantMsg: Message = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: assistantText,
        createdAt: new Date(),
      };

      conversation = {
        ...conversation,
        messages: [
          ...conversation.messages.filter((m) => !m.isLoading),
          assistantMsg,
        ],
      };
      this.updateConversation(conversation);
    } catch (err: any) {
      const errMsg: Message = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: 'Sorry, I encountered an error connecting to the AI. Please try again.',
        createdAt: new Date(),
      };
      conversation = {
        ...conversation,
        messages: [
          ...conversation.messages.filter((m) => !m.isLoading),
          errMsg,
        ],
      };
      this.updateConversation(conversation);
    } finally {
      this.isLoadingSubject.next(false);
    }
  }

  private async pollRunStatus(threadId: string, runId: string): Promise<string> {
    const POLL_INTERVAL_MS = 1500;
    const MAX_WAIT_MS = 180_000; // 3 min max
    const started = Date.now();

    while (Date.now() - started < MAX_WAIT_MS) {
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

      const result = await this.http
        .get<{
          status: string;
          run_id: string;
          thread_id: string;
          messages?: Array<{ text?: { value?: string } }>;
        }>(`${this.apiUrl}/chat/status`, {
          params: { thread_id: threadId, run_id: runId },
        })
        .toPromise();

      const status = result!.status;

      if (status === 'completed') {
        const msgs = result!.messages ?? [];
        const text = msgs[0]?.text?.value ?? '';
        return text || '(No response from agent)';
      }

      if (status === 'failed' || status === 'cancelled' || status === 'expired') {
        throw new Error(`Run ended with status: ${status}`);
      }
      // queued / in_progress → keep polling
    }

    throw new Error('Timed out waiting for agent response');
  }

  private updateConversation(conversation: Conversation): void {
    const conversations = this.conversationsSubject.value.map((c) =>
      c.id === conversation.id ? conversation : c
    );
    this.conversationsSubject.next(conversations);
    this.activeConversationSubject.next(conversation);
    this.saveToStorage(conversations);
  }

  deleteConversation(conversationId: string): void {
    const updated = this.conversationsSubject.value.filter((c) => c.id !== conversationId);
    this.conversationsSubject.next(updated);
    this.saveToStorage(updated);
    if (this.activeConversationSubject.value?.id === conversationId) {
      this.activeConversationSubject.next(updated[0] ?? null);
    }
  }

  clearAllConversations(): void {
    this.conversationsSubject.next([]);
    this.activeConversationSubject.next(null);
    localStorage.removeItem('northland_conversations');
  }
}
