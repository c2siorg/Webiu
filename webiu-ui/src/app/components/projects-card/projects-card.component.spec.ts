import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { RouterTestingModule } from '@angular/router/testing';

import { ProjectsCardComponent } from './projects-card.component';

describe('ProjectsCardComponent', () => {
  let component: ProjectsCardComponent;
  let fixture: ComponentFixture<ProjectsCardComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProjectsCardComponent, RouterTestingModule],
      providers: [provideHttpClient()],
    }).compileComponents();

    fixture = TestBed.createComponent(ProjectsCardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should link issues and pull requests to the repository owner', () => {
    fixture.componentRef.setInput('name', 'portal');
    fixture.componentRef.setInput('link', 'https://github.com/example-org/portal');
    fixture.detectChanges();

    const href = (title: string) =>
      fixture.nativeElement.querySelector(`a[title="${title}"]`).getAttribute('href');

    expect(href('Issues')).toBe('https://github.com/example-org/portal/issues');
    expect(href('Pull Requests')).toBe('https://github.com/example-org/portal/pulls');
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
});
