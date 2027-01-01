import { gql } from "@apollo/client";

export const GET_USER_PROGRESS_BY_USER_ID_LITE = gql`
  query MySurveyAssignments {
    userProgressSurveyByUserId: mySurveyAssignments {
      id
      userId
      subSurveyActivityId
      totalAssigned
      submitCount
      approvedCount
      rejectedCount
      blockCount
      docsBill
      lastUpdated
      superVisorId
      subSurveyActivity {
        id
        name
        status photoPolicy photosArchived archiveState
        activityType
        startDate
        endDate
        sampleType
      }
      district {
        id
        name
        city
        coderegion
      }
      village {
        id
        name
        coderegion
        districtId
      }
    }
  }
`;
