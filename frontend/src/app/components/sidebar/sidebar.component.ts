import { Component, OnInit, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ChatService, Conversation } from '../../services/chat.service';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss',
})
export class SidebarComponent implements OnInit {
  @Output() closeSidebar = new EventEmitter<void>();

  conversations: Conversation[] = [];
  activeConversation: Conversation | null = null;

  constructor(public chatService: ChatService) {}

  ngOnInit(): void {
    this.chatService.conversations$.subscribe((convs) => {
      this.conversations = convs;
    });
    this.chatService.activeConversation$.subscribe((conv) => {
      this.activeConversation = conv;
    });
  }

  async newChat(): Promise<void> {
    await this.chatService.startNewConversation();
    this.closeSidebar.emit();
  }

  selectConversation(conversation: Conversation): void {
    this.chatService.setActiveConversation(conversation);
    this.closeSidebar.emit();
  }

  deleteConversation(event: Event, conversationId: string): void {
    event.stopPropagation();
    this.chatService.deleteConversation(conversationId);
  }

  formatDate(date: Date): string {
    const d = new Date(date);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays} days ago`;
    return d.toLocaleDateString();
  }

  getGroupedConversations(): { label: string; items: Conversation[] }[] {
    const groups: { [key: string]: Conversation[] } = {};

    this.conversations.forEach((conv) => {
      const label = this.formatDate(conv.createdAt);
      if (!groups[label]) groups[label] = [];
      groups[label].push(conv);
    });

    return Object.entries(groups).map(([label, items]) => ({ label, items }));
  }
}
