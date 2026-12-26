import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { RouterTestingModule } from '@angular/router/testing';

import { ProjectsCardComponent } from './projects-card.component';
import { environment } from '../../../environments/environment';

describe('ProjectsCardComponent', () => {
  let component: ProjectsCardComponent;
  let fixture: ComponentFixture<ProjectsCardComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProjectsCardComponent, RouterTestingModule],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(ProjectsCardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('topic tags', () => {
    const tags = (): HTMLButtonElement[] =>
      Array.from(
        fixture.nativeElement.querySelectorAll('.projects__card__topic-tag'),
      );

    beforeEach(() => {
      fixture.componentRef.setInput('name', 'Webiu');
      fixture.componentRef.setInput('topics', ['gsoc', 'angular']);
      fixture.detectChanges();
    });

    it('should render topics as buttons', () => {
      expect(tags().length).toBe(2);
      expect(tags()[0].tagName).toBe('BUTTON');
      expect(tags()[0].getAttribute('aria-pressed')).toBe('false');
    });

    it('should emit the topic when a tag is clicked', () => {
      const emitted: string[] = [];
      component.topicSelected.subscribe((t) => emitted.push(t));

      tags()[1].click();

      expect(emitted).toEqual(['angular']);
    });

    it('should mark the active topic, ignoring case', () => {
      fixture.componentRef.setInput('activeTopic', 'GSOC');
      fixture.detectChanges();

      expect(tags()[0].classList).toContain(
        'projects__card__topic-tag--active',
      );
      expect(tags()[0].getAttribute('aria-pressed')).toBe('true');
      expect(tags()[1].getAttribute('aria-pressed')).toBe('false');
    });
  });

  describe('issue and pull request counts', () => {
    it('should display issue count from issuesAndPr endpoint instead of raw issue input', () => {
      const httpMock = TestBed.inject(HttpTestingController);
      const cardFixture = TestBed.createComponent(ProjectsCardComponent);
      cardFixture.componentRef.setInput('name', 'Webiu');
      cardFixture.componentRef.setInput('org', 'c2siorg');
      cardFixture.componentRef.setInput('repo', 'Webiu');
      cardFixture.componentRef.setInput('issue', 218);
      cardFixture.detectChanges();

      const req = httpMock.expectOne(
        `${environment.serverUrl}/api/v1/issues/issuesAndPr?org=c2siorg&repo=Webiu`,
      );
      req.flush({ issues: 98, pullRequests: 120 });
      cardFixture.detectChanges();

      const el: HTMLElement = cardFixture.nativeElement;
      expect(
        el.querySelector('.metric-badge[title="Issues"] span')?.textContent?.trim(),
      ).toBe('98 Issues');
      expect(
        el.querySelector('.metric-badge[title="Pull Requests"] span')?.textContent?.trim(),
      ).toBe('120 PRs');
    });
  });
});
