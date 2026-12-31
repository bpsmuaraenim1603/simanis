import { Field, Int, InputType, ID, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class DeletionCount {
  @Field() label!: string;
  @Field(() => Int) count!: number;
}

@ObjectType()
export class DeletionPreview {
  @Field() name!: string;
  @Field() revision!: string;
  @Field(() => [String]) blockers!: string[];
  @Field(() => [DeletionCount]) rows!: DeletionCount[];
}

@InputType()
export class DeleteByIdInput {
  @Field(() => ID)
  id!: string;
}

@ObjectType()
export class DeleteResult {
  @Field()
  success!: boolean;

  @Field({ nullable: true })
  message?: string;
}
