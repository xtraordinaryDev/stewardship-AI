import {
  Component,
  OnInit,
  OnDestroy,
  ViewChild,
  ElementRef,
  AfterViewChecked,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ChatService, Message, Conversation } from '../../services/chat.service';
import { SidebarComponent } from '../sidebar/sidebar.component';
import { Subscription } from 'rxjs';

@Component({
  selector: 'app-chat',
  standalone: true,
  imports: [CommonModule, FormsModule, SidebarComponent],
  templateUrl: './chat.component.html',
  styleUrl: './chat.component.scss',
})
export class ChatComponent implements OnInit, OnDestroy, AfterViewChecked {
  @ViewChild('messagesEnd') private messagesEnd!: ElementRef;
  @ViewChild('textarea') private textarea!: ElementRef<HTMLTextAreaElement>;

  messages: Message[] = [];
  activeConversation: Conversation | null = null;
  isLoading = false;
  inputText = '';
  sidebarOpen = false;
  private subs: Subscription[] = [];
  private shouldScroll = false;

  suggestedPrompts = [
    'What programs does Northland Habitat offer?',
    'How can I volunteer with Northland Habitat?',
    'How does the homeownership application work?',
    'Tell me about ReStore donation drop-offs',
  ];

  constructor(public chatService: ChatService) {}

  ngOnInit(): void {
    this.subs.push(
      this.chatService.activeConversation$.subscribe((conv) => {
        this.activeConversation = conv;
        this.messages = conv?.messages ?? [];
        this.shouldScroll = true;
      }),
      this.chatService.isLoading$.subscribe((loading) => {
        this.isLoading = loading;
        if (loading) this.shouldScroll = true;
      })
    );
  }

  ngAfterViewChecked(): void {
    if (this.shouldScroll) {
      this.scrollToBottom();
      this.shouldScroll = false;
    }
  }

  ngOnDestroy(): void {
    this.subs.forEach((s) => s.unsubscribe());
  }

  private scrollToBottom(): void {
    try {
      this.messagesEnd?.nativeElement?.scrollIntoView({ behavior: 'smooth' });
    } catch {}
  }

  async sendMessage(): Promise<void> {
    const text = this.inputText.trim();
    if (!text || this.isLoading) return;

    this.inputText = '';
    this.resetTextarea();
    await this.chatService.sendMessage(text);
  }

  async useSuggestedPrompt(prompt: string): Promise<void> {
    if (this.isLoading) return;
    this.inputText = prompt;
    await this.sendMessage();
  }

  onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.sendMessage();
    }
  }

  onInput(event: Event): void {
    const el = event.target as HTMLTextAreaElement;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 200) + 'px';
  }

  private resetTextarea(): void {
    if (this.textarea?.nativeElement) {
      this.textarea.nativeElement.style.height = 'auto';
    }
  }

  async startNewChat(): Promise<void> {
    await this.chatService.startNewConversation();
    this.sidebarOpen = false;
  }

  toggleSidebar(): void {
    this.sidebarOpen = !this.sidebarOpen;
  }

  formatMessage(content: string): string {
    return content
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\n/g, '<br>');
  }

  trackByMessage(_: number, msg: Message): string {
    return msg.id;
  }
}
