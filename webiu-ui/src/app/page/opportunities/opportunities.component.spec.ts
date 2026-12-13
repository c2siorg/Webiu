import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { OpportunitiesComponent } from './opportunities.component';

describe('OpportunitiesComponent', () => {
  let fixture: ComponentFixture<OpportunitiesComponent>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OpportunitiesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(OpportunitiesComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should show the beginner issues section before the openings', () => {
    const page: HTMLElement = fixture.nativeElement;
    const beginner = page.querySelector('app-beginner-issues');
    const openings = page.querySelector('.openings-section');

    expect(beginner).toBeTruthy();
    expect(
      beginner!.compareDocumentPosition(openings!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    http.expectOne((req) => req.url.endsWith('/api/v1/issues/beginner'));
    http.expectOne((req) => req.url.endsWith('/opportunities'));
  });
});
