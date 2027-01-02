import { Component, DestroyRef, Input, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { ProjectCacheService } from '../../services/project-cache.service';
import { prepareReadmeHtml } from '../../common/utils/readme-html';

@Component({
  selector: 'app-project-readme',
  standalone: true,
  templateUrl: './project-readme.component.html',
  styleUrls: ['./project-readme.component.scss'],
})
export class ProjectReadmeComponent implements OnInit {
  @Input() projectName = '';
  @Input() repoUrl = '';

  private projectService = inject(ProjectCacheService);
  private destroyRef = inject(DestroyRef);

  html = '';
  loading = true;
  error = false;

  ngOnInit(): void {
    this.projectService
      .getProjectReadme(this.projectName)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ html }) => {
          this.html = html ? prepareReadmeHtml(html, this.repoUrl) : '';
          this.loading = false;
        },
        error: () => {
          this.error = true;
          this.loading = false;
        },
      });
  }
}
