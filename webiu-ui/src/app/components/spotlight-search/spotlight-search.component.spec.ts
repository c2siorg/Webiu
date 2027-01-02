import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  ComponentFixture,
  fakeAsync,
  TestBed,
  tick,
} from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SearchService } from '../../services/search.service';
import { SpotlightSearchComponent } from './spotlight-search.component';

describe('SpotlightSearchComponent', () => {
  let fixture: ComponentFixture<SpotlightSearchComponent>;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [SpotlightSearchComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    fixture = TestBed.createComponent(SpotlightSearchComponent);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('shows results for the next search after a 503 in the same dialog', fakeAsync(() => {
    fixture.detectChanges();
    TestBed.inject(SearchService).open();
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;

    function search(query: string) {
      input.value = query;
      input.dispatchEvent(new Event('input'));
      tick(200);
      return http.expectOne((request) =>
        request.urlWithParams.endsWith(
          `/api/v1/projects/search?q=${query}&page=1&limit=6`,
        ),
      );
    }

    search('first').flush(null, {
      status: 503,
      statusText: 'Service Unavailable',
    });
    search('second').flush({
      total: 1,
      repositories: [
        {
          name: 'second-result',
          description: 'Matching project',
          language: 'TypeScript',
        },
      ],
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('second-result');
  }));
});
