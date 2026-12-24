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
});
