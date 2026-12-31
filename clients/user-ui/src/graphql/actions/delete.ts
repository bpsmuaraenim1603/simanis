import { gql } from "@apollo/client";

export const TEAM_DELETE_PREVIEW = gql`
  query SurveyTeamDeletionPreview($id: String!) {
    preview: surveyTeamDeletionPreview(id: $id) { name revision blockers rows { label count } }
  }
`;

export const ACTIVITY_DELETE_PREVIEW = gql`
  query SurveyActivityDeletionPreview($id: String!) {
    preview: surveyActivityDeletionPreview(id: $id) { name revision blockers rows { label count } }
  }
`;

export const DELETE_SURVEY_ACTIVITY = gql`
  mutation DeleteSurveyActivity($input: DeleteByIdInput!, $revision: String!) {
    deleteSurveyActivity(input: $input, revision: $revision) { success message }
  }
`;

export const DELETE_SUBSURVEY_ACTIVITY = gql`
  mutation DeleteSubSurveyActivity($input: DeleteByIdInput!, $revision: String!) {
    deleteSubSurveyActivity(input: $input, revision: $revision) { success message }
  }
`;

export const DELETE_USER_SURVEY_PROGRESS = gql`
  mutation DeleteUserSurveyProgress($input: DeleteByIdInput!) {
    deleteUserSurveyProgress(input: $input) { success message }
  }
`;

export const DELETE_JOBLETTER = gql`
  mutation DeleteJobLetter($input: DeleteByIdInput!) {
    deleteJobLetter(input: $input) { success message }
  }
`;
export const DELETE_SUBMIT_SPJ = gql`
  mutation DeleteSubmitSPJ($input: DeleteByIdInput!) {
    deleteSubmitSPJ(input: $input) { success message }
  }
`;
