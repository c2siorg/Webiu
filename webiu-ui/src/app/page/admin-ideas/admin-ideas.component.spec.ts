import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { throwError } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { GsocIdea, GsocService } from '../../services/gsoc.service';
import { ThemeService } from '../../services/theme.service';
import { AdminIdeasComponent } from './admin-ideas.component';

describe('AdminIdeasComponent idea numbering', () => {
  let component: AdminIdeasComponent;
  let createIdea: jasmine.Spy;
  let showError: jasmine.Spy;

  beforeEach(() => {
    createIdea = jasmine.createSpy('createIdea');
    showError = jasmine.createSpy('error');
    TestBed.configureTestingModule({
      imports: [AdminIdeasComponent],
      providers: [
        provideRouter([]),
        { provide: GsocService, useValue: { createIdea } },
        { provide: AuthService, useValue: {} },
        { provide: ThemeService, useValue: {} },
        { provide: ToastrService, useValue: { error: showError } },
      ],
    });
    component = TestBed.createComponent(AdminIdeasComponent).componentInstance;
    component.selectedProgramId = 'program-one';
  });

  it('suggests the next number after a deletion leaves a gap', () => {
    component.ideas = [
      { programId: 'program-one', projectNumber: 1 } as GsocIdea,
      { programId: 'program-one', projectNumber: 3 } as GsocIdea,
      { programId: 'other-program', projectNumber: 20 } as GsocIdea,
    ];

    component.openIdeaModal();

    expect(component.ideaForm.projectNumber).toBe(4);
  });

  it('keeps the form open and shows how to resolve a numbering conflict', () => {
    const message = 'Project number 1 is already in use in this program. Choose another number.';
    createIdea.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 409, error: { message } })),
    );
    component.openIdeaModal();
    component.ideaForm.title = 'Draft project title';

    component.saveIdea();

    expect(component.showIdeaModal).toBeTrue();
    expect(component.ideaForm.title).toBe('Draft project title');
    expect(showError).toHaveBeenCalledWith(message);
  });
});
