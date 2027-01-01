export const initialReviewForm = {
  /** 0: none is chosen yet. */
  rating: 0,
  ratingMissing: false,
  displayName: "",
  isAnonymous: false,
  contact: "",
  reviewText: "",
  errorMsg: "",
  submittedSuccess: false,
};

export function reviewFormAfterClose(form: typeof initialReviewForm) {
  return form.submittedSuccess ? initialReviewForm : form;
}
