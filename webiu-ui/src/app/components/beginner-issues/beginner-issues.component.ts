import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { environment } from '../../../environments/environment';

export interface BeginnerIssue {
  title: string;
  url: string;
  number: number;
  repo: string;
  labels: { name: string; color: string }[];
  comments: number;
  createdAt: string;
}

export interface BeginnerIssuesResponse {
  total: number;
  issues: BeginnerIssue[];
}

@Component({
  selector: 'app-beginner-issues',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './beginner-issues.component.html',
  styleUrls: ['./beginner-issues.component.scss'],
})
export class BeginnerIssuesComponent implements OnInit {
  private http = inject(HttpClient);
  private destroyRef = inject(DestroyRef);

  issues: BeginnerIssue[] = [];
  repos: string[] = [];
  selectedRepo = '';
  loading = true;
  error = false;

  readonly githubSearchUrl =
    'https://github.com/search?q=' +
    encodeURIComponent(
      'org:c2siorg is:issue is:open no:assignee label:"good first issue"',
    ) +
    '&type=issues';

  ngOnInit(): void {
    this.http
      .get<BeginnerIssuesResponse>(
        `${environment.serverUrl}/api/v1/issues/beginner`,
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.issues = res?.issues ?? [];
          this.repos = Array.from(new Set(this.issues.map((i) => i.repo))).sort(
            (a, b) => a.localeCompare(b),
          );
          this.loading = false;
        },
        error: () => {
          this.issues = [];
          this.repos = [];
          this.error = true;
          this.loading = false;
        },
      });
  }

  get visibleIssues(): BeginnerIssue[] {
    return this.selectedRepo
      ? this.issues.filter((issue) => issue.repo === this.selectedRepo)
      : this.issues;
  }

  onRepoChange(event: Event): void {
    this.selectedRepo = (event.target as HTMLSelectElement).value;
  }
}
