export const initialReviewForm = {
  rating: 5,
  displayName: "",
  isAnonymous: false,
  crmConsent: false,
  contact: "",
  reviewText: "",
  consent: true,
  errorMsg: "",
  submittedSuccess: false,
};

export function reviewFormAfterClose(form: typeof initialReviewForm) {
  return form.submittedSuccess ? initialReviewForm : form;
}
